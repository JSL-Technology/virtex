import { Injectable, OnModuleInit } from '@nestjs/common';
import { Between, In, IsNull, Not, Repository } from 'typeorm';
import {
  PurchaseFiscalDocument,
  PurchaseFiscalQuery,
  PurchaseFiscalRecordsSource,
} from '../contracts/fiscal-records/purchase-fiscal-records.contract';
import { PurchaseFiscalRecordsRegistry } from '../contracts/fiscal-records/purchase-fiscal-records.registry';
import { roundAmount } from '../common/money';
import { toIsoDate } from '../common/dates';
import { vendorBillName } from './vendor-bill-name';
import { SelfIssuedBillsService } from './self-issued-bills.service';
import { VendorBill, VendorBillStatus } from './entities/vendor-bill.entity';
import { VendorDebitNote, VendorDebitNoteStatus } from './entities/vendor-debit-note.entity';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

/** The states of a document of the company's own under which the authority holds nothing valid. */
const NEVER_FILED: ReadonlySet<string> = new Set(['REJECTED', 'WITHDRAWN']);

const NOT_ISSUED = [VendorBillStatus.DRAFT, VendorBillStatus.VOID, VendorBillStatus.REJECTED];

/**
 * What Purchasing tells a purchases return: the supplier bills and credit notes of a period, with
 * their fiscal numbers and figures. See `PurchaseFiscalRecordsSource`.
 */
@Injectable()
export class PurchaseFiscalRecordsProvider implements PurchaseFiscalRecordsSource, OnModuleInit {
  readonly sourceName = 'accounts-payable';

  constructor(
    @InjectTenantRepository(VendorBill)
    private readonly bills: Repository<VendorBill>,
    @InjectTenantRepository(VendorDebitNote)
    private readonly debitNotes: Repository<VendorDebitNote>,
    private readonly registry: PurchaseFiscalRecordsRegistry,
    private readonly selfIssued: SelfIssuedBillsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async fiscalDocuments(query: PurchaseFiscalQuery): Promise<PurchaseFiscalDocument[]> {
    const [bills, notes, paymentCodes] = await Promise.all([
      // The supplier is the bill's own (L-8c): the supplier record is not read.
      this.bills.find({
        loadEagerRelations: false,
        where: {
          organizationId: query.organizationId,
          date: Between(query.from, query.to),
          supplierFiscalNumber: Not(IsNull()),
          status: Not(In(NOT_ISSUED)),
        },
        order: { date: 'ASC', supplierFiscalNumber: 'ASC' },
      }),
      // A voided note is left out the way a voided bill is: the reversal took its effect back.
      this.debitNotes.find({
        relations: ['vendorBill'],
        loadEagerRelations: false,
        where: {
          organizationId: query.organizationId,
          date: Between(query.from, query.to),
          supplierFiscalNumber: Not(IsNull()),
          status: VendorDebitNoteStatus.POSTED,
        },
        order: { date: 'ASC', number: 'ASC' },
      }),
      this.paymentFiscalCodes(query.organizationId),
    ]);

    // A bill issued in an earlier month and paid in this one with a withholding is sent again: the
    // DGII's 606 instructivo («Remisión de facturas por segunda vez para reportar retenciones») has
    // the withholding reported in the month it was made, on the bill's NCF and original date. The
    // first remission carried the bill without it (see `purchases606`).
    const paidLater = await this.bills
      .createQueryBuilder('bill')
      .where('bill.organizationId = :organizationId', { organizationId: query.organizationId })
      .andWhere('bill.date < :fromDate', { fromDate: query.from })
      .andWhere('bill.paidAt BETWEEN :fromDate AND :toDate', { fromDate: query.from, toDate: query.to })
      .andWhere('bill.supplierFiscalNumber IS NOT NULL')
      .andWhere('bill.status NOT IN (:...excluded)', { excluded: NOT_ISSUED })
      .andWhere('(bill.taxWithheld > 0 OR bill.incomeTaxWithheld > 0)')
      .orderBy('bill.date', 'ASC')
      .addOrderBy('bill.supplierFiscalNumber', 'ASC')
      .getMany();
    bills.push(...paidLater);
    const invalid = await this.withoutValidDocument(query.organizationId, bills);

    // One chronology: a note sits after the bills of its own day, as it was received after them.
    return [...bills.map((bill) => fromBill(bill, paymentCodes, invalid)), ...notes.map(fromCreditNote)]
      .map((document, index) => ({ document, index }))
      .sort((a, b) => a.document.date.localeCompare(b.document.date) || a.index - b.index)
      .map(({ document }) => document);
  }

  async foreignPurchases(query: PurchaseFiscalQuery, homeCountry: string): Promise<PurchaseFiscalDocument[]> {
    const bills = await this.bills
      .createQueryBuilder('bill')
      .where('bill.organizationId = :organizationId', { organizationId: query.organizationId })
      .andWhere('bill.date BETWEEN :fromDate AND :toDate', { fromDate: query.from, toDate: query.to })
      .andWhere('bill.status NOT IN (:...excluded)', { excluded: NOT_ISSUED })
      // Where the supplier was established when the bill was recorded, in the form the column holds
      // (`CK_vendor_bills_supplier_country`). A supplier that never said is not abroad.
      .andWhere('bill.supplierCountry IS NOT NULL AND bill.supplierCountry <> :home', { home: homeCountry.toUpperCase() })
      .orderBy('bill.date', 'ASC')
      .addOrderBy('bill.id', 'ASC')
      .getMany();
    const paymentCodes = await this.paymentFiscalCodes(query.organizationId);
    const invalid = await this.withoutValidDocument(query.organizationId, bills);
    return bills.map((bill) => fromBill(bill, paymentCodes, invalid));
  }

  /** The bills whose own document its authority rejected, or that was withdrawn before it had one. */
  private async withoutValidDocument(organizationId: string, bills: readonly VendorBill[]): Promise<ReadonlySet<string>> {
    const standings = await this.selfIssued.standings(organizationId, bills);
    return new Set([...standings].filter(([, standing]) => NEVER_FILED.has(standing.status)).map(([id]) => id));
  }

  /**
   * The authority's code for each of the company's payment methods, where its market publishes a
   * catalogue (`payment_methods.fiscal_code`).
   *
   * Read by SQL, scoped to the tenant: the catalogue is Treasury's table and a purchases return is
   * not a reason for Purchasing to depend on Treasury. The purchase records which method settled it,
   * as the invoice does on the sales side; what an authority calls that method is the method's own.
   */
  private async paymentFiscalCodes(organizationId: string): Promise<ReadonlyMap<string, string>> {
    const rows: Array<{ code: string; fiscal_code: string | null }> = await this.bills.manager.query(
      `SELECT "code", "fiscal_code" FROM "payment_methods" WHERE "organization_id" = $1`,
      [organizationId],
    );
    return new Map(rows.filter((row) => row.fiscal_code).map((row) => [row.code, row.fiscal_code as string]));
  }
}

/** The supplier a purchase record names: the one its bill froze (L-8c). */
function supplierOf(
  bill: VendorBill,
): Pick<PurchaseFiscalDocument, 'supplierName' | 'supplierTaxId' | 'supplierTaxIdType' | 'supplierTaxIdCountry' | 'supplierCountry'> {
  return {
    supplierName: bill.supplierName,
    supplierTaxId: bill.supplierTaxId,
    supplierTaxIdType: bill.supplierTaxIdType,
    supplierTaxIdCountry: bill.supplierTaxIdCountry,
    supplierCountry: bill.supplierCountry,
  };
}

/** A credit note whose bill is not loaded names nobody, and the return refuses it by its fields. */
const NO_SUPPLIER = {
  supplierName: null,
  supplierTaxId: null,
  supplierTaxIdType: null,
  supplierTaxIdCountry: null,
  supplierCountry: null,
} as const;

function fromBill(bill: VendorBill, paymentCodes: ReadonlyMap<string, string>, invalid: ReadonlySet<string>): PurchaseFiscalDocument {
  return {
    kind: 'bill',
    reference: vendorBillName(bill),
    // Who the bill was with, as it froze them (L-8c): a supplier corrected later does not rewrite a
    // month already filed.
    ...supplierOf(bill),
    fiscalNumber: bill.supplierFiscalNumber ?? null,
    withoutValidDocument: invalid.has(bill.id),
    supplierDocumentNumber: bill.supplierInvoiceNumber?.trim() || null,
    modifiedFiscalNumber: bill.modifiedSupplierFiscalNumber ?? null,
    date: toIsoDate(bill.date),
    paidOn: bill.paidAt ? toIsoDate(bill.paidAt) : null,
    fiscalAttributes: bill.fiscalAttributes ?? {},
    withholdingRegimeCodes: bill.withholdingRegimeCodes ?? [],
    paymentFiscalCode: (bill.paymentMethodCode && paymentCodes.get(bill.paymentMethodCode)) || null,
    servicesAmount: num(bill.servicesAmount),
    goodsAmount: num(bill.goodsAmount),
    taxAmount: num(bill.taxAmount),
    taxWithheld: num(bill.taxWithheld),
    taxProportional: num(bill.taxProportional),
    taxToCost: num(bill.taxToCost),
    incomeTaxWithheld: num(bill.incomeTaxWithheld),
    exciseAmount: num(bill.exciseAmount),
    otherTaxes: num(bill.otherTaxes),
    serviceCharge: num(bill.serviceCharge),
    total: num(bill.total),
    currencyCode: bill.currencyCode,
    exchangeRate: rateOf(bill.exchangeRate),
  };
}

/**
 * A supplier's credit note, as the 606 reports it: its own NCF, the bill's as the one it modifies,
 * the tax it gives back, and its amount before tax split between services and goods the way the
 * bill was.
 */
function fromCreditNote(note: VendorDebitNote): PurchaseFiscalDocument {
  const bill = note.vendorBill;
  const { services, goods } = splitLikeBill(note, bill);
  return {
    kind: 'credit_note',
    reference: note.number,
    // The supplier of the bill it corrects, as that bill froze them.
    ...(bill ? supplierOf(bill) : NO_SUPPLIER),
    fiscalNumber: note.supplierFiscalNumber,
    withoutValidDocument: false,
    supplierDocumentNumber: null,
    modifiedFiscalNumber: bill?.supplierFiscalNumber ?? null,
    date: toIsoDate(note.date),
    paidOn: null,
    // The note is classified as the purchase it corrects, and how that purchase was paid is not
    // what a note says: a return that codes a note on that column codes it itself.
    fiscalAttributes: bill?.fiscalAttributes ?? {},
    withholdingRegimeCodes: [],
    paymentFiscalCode: null,
    servicesAmount: services,
    goodsAmount: goods,
    taxAmount: num(note.taxAmount),
    taxWithheld: 0,
    taxProportional: 0,
    taxToCost: 0,
    incomeTaxWithheld: 0,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: num(note.amount),
    // A supplier's note is in the bill's currency, booked at the bill's rate (`VendorDebitNotesService`).
    currencyCode: bill?.currencyCode ?? '',
    exchangeRate: rateOf(bill?.exchangeRate),
  };
}

/**
 * The note records one amount; the return wants services and goods apart, and the bill's own
 * proportion is the only split that is not invented. A bill with neither figure recorded — one
 * entered before the split existed — puts the whole amount under goods, its default
 * classification. Goods take the rounding remainder, so the two always add up.
 */
export function splitLikeBill(
  note: Pick<VendorDebitNote, 'amount' | 'taxAmount'>,
  bill: Pick<VendorBill, 'servicesAmount' | 'goodsAmount'> | undefined,
): { services: number; goods: number } {
  const net = roundAmount(num(note.amount) - num(note.taxAmount));
  const billServices = num(bill?.servicesAmount);
  const billNet = roundAmount(billServices + num(bill?.goodsAmount));
  if (billNet <= 0) return { services: 0, goods: net };
  const services = roundAmount((net * billServices) / billNet);
  return { services, goods: roundAmount(net - services) };
}

function num(value: number | string | null | undefined): number {
  return Number(value ?? 0);
}

/** A booked rate, or 1 where none was stored: a document in the books' own currency. */
function rateOf(rate: number | string | null | undefined): number {
  const value = Number(rate);
  return Number.isFinite(value) && value > 0 ? value : 1;
}
