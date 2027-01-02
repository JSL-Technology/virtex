import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AfterCommit } from '../contracts/transactions/after-commit.contract';
import { FiscalNumberStretch, IssuedFiscalNumbersSource } from '../contracts/fiscal-records/issued-fiscal-numbers.contract';
import { IssuedFiscalNumbersRegistry } from '../contracts/fiscal-records/issued-fiscal-numbers.registry';
import {
  SelfIssuedDocument,
  SelfIssuedNumber,
  SelfIssuedPurchase,
  SelfIssuedPurchaseRegistry,
  SelfIssuedPurchaseSource,
  SelfIssuedRequest,
  SelfIssuedStanding,
  VENDOR_BILL_PURCHASES,
} from '../contracts/fiscal-records/self-issued-purchase.contract';
import { roundAmount } from '../common/money';
import { toIsoDate } from '../common/dates';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { electronicEquivalentOf, fiscalAuthorityOf, selfIssuedDocumentFor, type PaymentSettlementKind } from '../markets';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { VendorBill, VendorBillStatus } from './entities/vendor-bill.entity';
import { VendorBillLineNature } from './entities/vendor-bill-line.entity';
import { assertSelfIssuedBill, SelfIssuedBillFacts, SelfIssuedBillSupplier, withLineTax, withStatedTax } from './self-issued-bill.rules';
import { billSupplier, SUPPLIER_SNAPSHOT_COLUMNS, supplierSnapshotOf, type SupplierSnapshot } from './supplier-snapshot';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { companyCountryOf } from '../organizations/contracts/company.contract';

/** The states of a bill that is in the books, and so whose document exists. */
const POSTED: ReadonlySet<VendorBillStatus> = new Set([VendorBillStatus.OPEN, VendorBillStatus.PARTIALLY_PAID, VendorBillStatus.PAID]);

/**
 * The supplier bills backed by a document the company issues itself — a Dominican E41, E43 or E47
 * (QA-01) — on Purchasing's side: which bill may carry one, when it is issued, and what of the bill
 * the document says. Numbering, signing, sending and following it up are electronic invoicing's,
 * reached through {@link SelfIssuedPurchaseRegistry}; neither module imports the other.
 *
 * It answers two questions for the platform as well: what a bill says, for the document built from
 * it ({@link SelfIssuedPurchaseSource}), and which numbers of a range its bills already carry
 * ({@link IssuedFiscalNumbersSource}), so a range is never registered over them.
 */
@Injectable()
export class SelfIssuedBillsService implements SelfIssuedPurchaseSource, IssuedFiscalNumbersSource, OnModuleInit {
  readonly sourceName = VENDOR_BILL_PURCHASES;

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly documents: SelfIssuedPurchaseRegistry,
    private readonly issuedNumbers: IssuedFiscalNumbersRegistry,
    private readonly afterCommit: AfterCommit,
  ) {}

  onModuleInit(): void {
    this.documents.registerSource(this);
    this.issuedNumbers.register(this);
  }

  // ── The bill's life ───────────────────────────────────────────────────────

  /** Whether the bill, as it stands, may carry the document it asks for; refused naming why not. */
  assertDocumentable(countryCode: string, bill: VendorBill, supplier: SelfIssuedBillSupplier): void {
    if (!bill.selfIssuedDocumentType) return;
    // Once drawn, the number is the document's own.
    const statedNumber = bill.fiscalSequence ? null : bill.supplierFiscalNumber;
    assertSelfIssuedBill(countryCode, { ...factsOf(bill), documentType: bill.selfIssuedDocumentType, statedNumber }, supplier);
  }

  /**
   * A number of the company's own typed from paper — a Dominican B11, B13 or B17 — refused where its
   * electronic document was owed: the authority would not recognise the purchase by it. A supplier's
   * own number is none of these.
   */
  async assertPaperNumber(manager: EntityManager, request: SelfIssuedRequest & { document: string }): Promise<void> {
    const { organizationId, countryCode, documentType, date, document } = request;
    if (!selfIssuedDocumentFor(countryCode, electronicEquivalentOf(countryCode, documentType))) return;
    const electronic = await this.documents.optionalIssuer()?.electronicOwedFor(manager, { organizationId, countryCode, documentType, date });
    if (electronic) {
      throw new BadRequestError('accounts_payable.self_issued_document_on_paper', { document, electronic, authority: fiscalAuthorityOf(countryCode) });
    }
  }

  /**
   * Before a bill waits for an approval: its document could be issued as it stands. Nothing is
   * numbered; an approver is not asked for a bill that would then be refused.
   */
  async rehearse(manager: EntityManager, bill: VendorBill): Promise<void> {
    if (!bill.selfIssuedDocumentType) return;
    await this.documents
      .requireIssuer()
      .rehearse(manager, { ...(await this.request(manager, bill)), purchaseId: bill.id }, (issued) => this.write(manager, bill, issued));
  }

  /**
   * As the bill is posted, in its transaction: draw the document's number, write it on the bill and
   * owe the document to the authority, which is sent once the bill commits. A document the regime
   * would refuse refuses the posting, and no number is spent.
   */
  async issue(manager: EntityManager, bill: VendorBill): Promise<void> {
    if (!bill.selfIssuedDocumentType) return;
    const issuer = this.documents.requireIssuer();
    const issued = await issuer.issue(manager, { ...(await this.request(manager, bill)), purchaseId: bill.id }, (number) =>
      this.write(manager, bill, number),
    );
    stamp(bill, issued);
    await this.sendAfterCommit(manager, bill.organizationId, bill.id);
  }

  /**
   * Before a posted bill is voided: its document is withdrawn, and the void refused while the
   * authority holds it or may hold it. Asked of every posted bill: one documented on paper during a
   * contingency carries no document of ours, and may have an e-CF that replaces it at the authority.
   */
  async withdrawForVoid(manager: EntityManager, bill: VendorBill, actorUserId: string | null, reason: string): Promise<void> {
    const current = bill.selfIssuedDocumentType && bill.fiscalSequence ? numberOf(bill) : null;
    if (!current && (!POSTED.has(bill.status) || !bill.supplierFiscalNumber)) return;
    const issuer = current ? this.documents.requireIssuer() : this.documents.optionalIssuer();
    await issuer?.withdrawForVoid(manager, { organizationId: bill.organizationId, purchaseId: bill.id, actorUserId, reason, current });
  }

  /**
   * Send again, corrected, a document its authority rejected or never received. What is corrected is
   * the supplier's record — its name, its identifier, its address: the bill takes it again
   * (`restateCounterparty`) and the document is built from it. The amounts are the books': a bill
   * with wrong amounts is voided and entered again.
   */
  async reissue(billId: string, organizationId: string, reason: string, actorUserId: string | null): Promise<SelfIssuedDocument | null> {
    await this.db.transaction(async (manager) => {
      const bill = await this.lockedWithLines(manager, organizationId, billId);
      if (!bill.selfIssuedDocumentType || !bill.fiscalSequence || !POSTED.has(bill.status)) {
        throw new BadRequestError('accounts_payable.self_issued_document_none_to_reissue');
      }
      Object.assign(bill, await this.restated(manager, organizationId, bill));
      this.assertDocumentable(await companyCountryOf(manager, organizationId), bill, billSupplier(bill, bill.vendor));
      await this.documents.requireIssuer().reissue(
        manager,
        { organizationId, purchaseId: bill.id, actorUserId, reason: reason.trim(), current: numberOf(bill) },
        (issued) => this.write(manager, bill, issued),
      );
      await this.sendAfterCommit(manager, organizationId, bill.id);
    });
    return this.document(billId, organizationId);
  }

  // ── Where the documents stand ─────────────────────────────────────────────

  /** The bill's own document, with every attempt its authority rejected; null where it has none. */
  async document(billId: string, organizationId: string): Promise<SelfIssuedDocument | null> {
    return (await this.documents.optionalIssuer()?.document(organizationId, billId)) ?? null;
  }

  /** Where the document of each bill that has one stands. */
  async standings(organizationId: string, bills: readonly Pick<VendorBill, 'id' | 'selfIssuedDocumentType'>[]): Promise<Map<string, SelfIssuedStanding>> {
    const ids = bills.filter((bill) => bill.selfIssuedDocumentType).map((bill) => bill.id);
    const issuer = this.documents.optionalIssuer();
    return ids.length && issuer ? issuer.standings(organizationId, ids) : new Map();
  }

  // ── What the platform asks ────────────────────────────────────────────────

  async restateCounterparty(manager: EntityManager, organizationId: string, purchaseId: string): Promise<void> {
    const bill = await manager.findOne(VendorBill, { where: { id: purchaseId, organizationId }, loadEagerRelations: false });
    if (!bill) throw new NotFoundError('accounts_payable.vendor_bill_id_not_found', { id: purchaseId });
    await this.restated(manager, organizationId, bill);
  }

  /**
   * The bill's supplier taken again from the supplier's record, exactly as it stands, and written.
   * `TR_vendor_bills_supplier_frozen` lets a posted bill take it only while no document the company
   * issued for the purchase has been accepted.
   */
  private async restated(manager: EntityManager, organizationId: string, bill: Pick<VendorBill, 'id' | 'vendorId'>): Promise<SupplierSnapshot> {
    const supplier = await manager.findOneOrFail(Supplier, {
      where: { id: bill.vendorId, organizationId },
      select: ['id', ...SUPPLIER_SNAPSHOT_COLUMNS],
    });
    const snapshot = supplierSnapshotOf(supplier);
    await manager.update(VendorBill, { id: bill.id, organizationId }, snapshot);
    return snapshot;
  }

  async read(
    manager: EntityManager,
    organizationId: string,
    purchaseId: string,
    issuedAs: string | null = null,
  ): Promise<SelfIssuedPurchase | null> {
    const bill = await manager.findOne(VendorBill, { where: { id: purchaseId, organizationId }, relations: ['lines', 'vendor'] });
    const documentType = issuedAs ?? bill?.selfIssuedDocumentType;
    if (!bill || !documentType) return null;
    // Named as the bill froze them (L-8c); how to reach them is the supplier record's.
    const supplier = billSupplier(bill, bill.vendor);
    const contact = bill.vendor;
    // Documented on paper: nothing asked the bill, when it was entered, for what its e-CF declares.
    const lines = issuedAs ? withStatedTax(bill.lines, Number(bill.taxAmount ?? 0), bill.currencyCode) : withLineTax(bill.lines);
    if (issuedAs) {
      assertSelfIssuedBill(await companyCountryOf(manager, organizationId), { ...factsOf(bill), lines, documentType, statedNumber: null }, supplier);
    }
    return {
      id: bill.id,
      organizationId,
      branchId: bill.branchId ?? null,
      documentType,
      fiscalNumber: bill.supplierFiscalNumber ?? null,
      fiscalSequence: bill.fiscalSequence ?? null,
      fiscalSeries: bill.fiscalSeries ?? null,
      fiscalNumberExpiresOn: bill.fiscalNumberExpiresOn ? toIsoDate(bill.fiscalNumberExpiresOn) : null,
      date: toIsoDate(bill.date),
      dueDate: toIsoDate(bill.dueDate),
      currencyCode: bill.currencyCode,
      exchangeRate: Number(bill.exchangeRate) > 0 ? Number(bill.exchangeRate) : 1,
      paymentKind: await paymentKindOf(manager, organizationId, bill.paymentMethodCode),
      counterparty: {
        name: supplier.name,
        taxId: supplier.taxId,
        documentType: supplier.documentType,
        documentCountry: supplier.documentCountry,
        country: supplier.country,
        taxpayerType: supplier.taxpayerType,
        address: contact?.address ?? null,
        email: contact?.email ?? null,
        contactPerson: contact?.contactPerson ?? null,
        phone: contact?.phone ?? null,
      },
      lines: lines.map((line) => ({
        description: line.product,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        total: Number(line.total),
        // As the bill was classified: a line with nothing stated is a service (`VendorBillFiguresService`).
        nature: line.nature === VendorBillLineNature.GOODS ? 'GOODS' : 'SERVICES',
        taxRate: Number(line.taxRate ?? 0),
        taxAmount: line.taxAmount,
      })),
      subtotal: roundAmount(Number(bill.goodsAmount) + Number(bill.servicesAmount)),
      taxAmount: Number(bill.taxAmount),
      total: Number(bill.total),
      taxWithheld: Number(bill.taxWithheld),
      incomeTaxWithheld: Number(bill.incomeTaxWithheld),
    };
  }

  /** Voided bills too: their number was issued, and the authority may know it. */
  countWithin(manager: EntityManager, stretch: FiscalNumberStretch): Promise<number> {
    return manager
      .getRepository(VendorBill)
      .createQueryBuilder('bill')
      .where('bill.organizationId = :organizationId', { organizationId: stretch.organizationId })
      .andWhere('bill.selfIssuedDocumentType = :documentType', { documentType: stretch.documentType })
      .andWhere('bill.fiscalSeries = :series', { series: stretch.series })
      .andWhere('bill.fiscalSequence BETWEEN :from AND :to', { from: stretch.from, to: stretch.to })
      .getCount();
  }

  // ──────────────────────────────────────────────────────────────────────────

  private async request(manager: EntityManager, bill: VendorBill): Promise<SelfIssuedRequest> {
    return {
      organizationId: bill.organizationId,
      countryCode: await companyCountryOf(manager, bill.organizationId),
      documentType: bill.selfIssuedDocumentType as string,
      date: toIsoDate(bill.date),
    };
  }

  /** The number on the bill, in the database: the document is read back from there to be built. */
  private async write(manager: EntityManager, bill: Pick<VendorBill, 'id' | 'organizationId'>, issued: SelfIssuedNumber): Promise<void> {
    await manager.update(
      VendorBill,
      { id: bill.id, organizationId: bill.organizationId },
      {
        selfIssuedDocumentType: issued.documentType,
        supplierFiscalNumber: issued.fiscalNumber,
        fiscalSequence: issued.sequence,
        fiscalSeries: issued.series,
        fiscalNumberExpiresOn: issued.expiresOn,
      },
    );
  }

  private async sendAfterCommit(manager: EntityManager, organizationId: string, billId: string): Promise<void> {
    const issuer = this.documents.requireIssuer();
    await this.afterCommit.runAfterCommit(manager, `vendor-bill-document:${billId}`, async () => issuer.transmit(organizationId, billId));
  }

  private async lockedWithLines(manager: EntityManager, organizationId: string, billId: string): Promise<VendorBill> {
    // The row alone: `FOR UPDATE` cannot be applied to the outer joins its relations produce.
    await manager.query(`SELECT 1 FROM "vendor_bills" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [billId, organizationId]);
    const bill = await manager.findOne(VendorBill, { where: { id: billId, organizationId }, relations: ['lines', 'vendor'] });
    if (!bill) throw new NotFoundError('accounts_payable.vendor_bill_id_not_found', { id: billId });
    return bill;
  }
}

/** What of a bill decides whether a document of the company's own can declare it. */
function factsOf(bill: VendorBill): Omit<SelfIssuedBillFacts, 'documentType' | 'statedNumber'> {
  return {
    modifiedNumber: bill.modifiedSupplierFiscalNumber,
    lines: bill.lines ?? [],
    taxAmount: Number(bill.taxAmount ?? 0),
    exciseAmount: Number(bill.exciseAmount ?? 0),
    otherTaxes: Number(bill.otherTaxes ?? 0),
    serviceCharge: Number(bill.serviceCharge ?? 0),
    goodsAmount: Number(bill.goodsAmount ?? 0),
    servicesAmount: Number(bill.servicesAmount ?? 0),
  };
}

/** The number a bill carries, as it was drawn. */
function numberOf(bill: VendorBill): SelfIssuedNumber {
  return {
    fiscalNumber: bill.supplierFiscalNumber as string,
    documentType: bill.selfIssuedDocumentType as string,
    sequence: Number(bill.fiscalSequence),
    series: bill.fiscalSeries ?? '',
    expiresOn: bill.fiscalNumberExpiresOn ? toIsoDate(bill.fiscalNumberExpiresOn) : null,
  };
}

/** The same number on the bill in hand, which the posting goes on writing from. */
function stamp(bill: VendorBill, issued: SelfIssuedNumber): void {
  bill.selfIssuedDocumentType = issued.documentType;
  bill.supplierFiscalNumber = issued.fiscalNumber;
  bill.fiscalSequence = issued.sequence;
  bill.fiscalSeries = issued.series;
  bill.fiscalNumberExpiresOn = issued.expiresOn;
}

/**
 * How the method the bill names settles (`payment_methods.kind`), or null where it names none. By
 * SQL, scoped to the tenant: the catalogue is Treasury's table (see `PurchaseFiscalRecordsProvider`).
 */
async function paymentKindOf(manager: EntityManager, organizationId: string, code: string | null | undefined): Promise<PaymentSettlementKind | null> {
  if (!code) return null;
  const [method]: Array<{ kind: PaymentSettlementKind }> = await manager.query(
    `SELECT "kind" FROM "payment_methods" WHERE "organization_id" = $1 AND "code" = $2`,
    [organizationId, code],
  );
  return method?.kind ?? null;
}
