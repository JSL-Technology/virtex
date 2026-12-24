import { DocumentLot, normaliseDocumentLots } from '../inventory/contracts/stock-lots.contract';
import { UnitConversionPort } from '../inventory/contracts/unit-conversion.contract';
import { recordCapturedRecord } from '../contracts/ai/provenance.contract';
import { PurchaseOrderLine } from '../procurement/entities/purchase-order-line.entity';
import { PurchaseOrder } from '../procurement/entities/purchase-order.entity';
import { VendorBillLine, VendorBillLineNature } from './entities/vendor-bill-line.entity';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, DataSource, EntityManager, FindOperator } from 'typeorm';
import { MatchException, VendorBill, VendorBillStatus } from './entities/vendor-bill.entity';
import { CreateVendorBillDto } from './dto/create-vendor-bill.dto';
import { UpdateVendorBillDto } from './dto/update-vendor-bill.dto';
import { QuoteVendorBillDto, type VendorBillQuote } from './dto/quote-vendor-bill.dto';
import { PayVendorBillsDto } from './dto/pay-vendor-bills.dto';
import { PaymentBatch, PaymentBatchStatus } from './entities/payment-batch.entity';
import { AccountingPostingPort, ModuleSlug } from '../journal-entries/accounting-posting.port';
import { Supplier, SupplierStatus } from '../suppliers/entities/supplier.entity';
import { assertRecordable, VendorBillFiguresService, type BillFigureLine, type BillFigures } from './vendor-bill-figures.service';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { OrgSettingsService } from '../organizations/services/org-settings.service';
import { VendorPayment } from './entities/vendor-payment.entity';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AfterCommit } from '../contracts/transactions/after-commit.contract';
import type { VendorBillPostedEvent, VendorBillVoidedEvent } from './events/vendor-bill.events';
import { BUSINESS_EVENTS } from '../contracts/business-events/business-events.contract';
import { GoodsReceiptPort } from '../inventory/contracts/goods-receipt.contract';
import { PurchaseOrderStatus } from '../procurement/entities/purchase-order.entity';
import {
  CreateJournalEntryDto,
  CreateJournalEntryLineDto,
} from '../journal-entries/dto/create-journal-entry.dto';
import { WorkflowsService } from '../workflows/workflows.service';
import { DocumentTypeForApproval } from '../workflows/entities/approval-policy.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { resolveAccountByRole } from './payables-accounts';
import { allocateDocumentNumber, DOCUMENT_SEQUENCE_SCOPE } from '../shared/numbering/document-numbers';
import { BankAccount } from '../treasury/entities/bank-account.entity';
import { AccountRole } from '../chart-of-accounts/enums/account-enums';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../i18n/localized.exception';
import { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import { convert, roundAmount, toCents } from '../common/money';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { toIsoDate } from '../common/dates';
import { supplierDocumentRefused } from './supplier-document-refusal';
import { vendorBillName } from './vendor-bill-name';
import {
  checkReceivedDocument,
  fiscalAuthorityOf,
  marketFor,
  purchaseAttributesOf,
  selfIssuedDocumentFor,
  validatePurchaseAttributes,
  validateTaxId,
} from '../markets';
import { VendorBillAttachment } from './entities/vendor-bill-attachment.entity';
import { SelfIssuedBillsService } from './self-issued-bills.service';
import type { SelfIssuedDocument, SelfIssuedStanding } from '../contracts/fiscal-records/self-issued-purchase.contract';
import { documentKey, lockSupplierDocument, ReceivedDocumentAnswerRegistry } from '../contracts/fiscal-records/received-document-answer.contract';
import { supplierInvoiceKey } from './supplier-invoice-key';
import { applyBranchScope, assertDocumentInScope, loadBranchScope, reassignDocumentBranch, resolveDocumentBranch } from '../organizations/contracts/branch.contract';
import { openPartyEntries } from '../contracts/accounting/party-ledger.contract';
import { addEntriesToAging, addToAgingRow, agingRowsAndTotals, daysPastDue, emptyAgingRow, type AgingReport, type AgingRow } from '../shared/statements/aging-report';
import { BudgetControlRegistry } from '../contracts/budget-control/budget-control.contract';
import { described, LedgerText } from '../contracts/ledger-posting/ledger-text';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';

/** A bill as a list shows it: with where the document the company issued for it stands, if it issued one. */
export type ListedVendorBill = VendorBill & { selfIssuedStanding: SelfIssuedStanding | null };

/** Quantities carry six decimals, like the order lines they are matched against. */
const roundQuantity = (value: number): number => roundAmount(value, 6);

/**
 * Supplier invoices: recording them, approving them, paying them, and ageing what is left.
 *
 * ## What was missing
 *
 * There was no way to pay a bill. `createPaymentBatch` existed but no controller exposed it and
 * nothing called it — dead code — and had it been reachable it would have paid every selected bill
 * in full, with no partial payment, no discount and no withholding, summing balances across
 * currencies as if they were the same unit. It also summed `bill.balance`, a `decimal` column with
 * no transformer, so `0 + "1500.00" + "200.00"` produced the string `"01500.00200.00"`, which
 * `Number()` turns into `NaN`, which the posting service's `Math.abs(d − c) > 0.01` check then
 * accepted as balanced.
 *
 * ## Tax reached the report but never the ledger
 *
 * `VendorBill` models the DGII 606 breakdown in detail — ITBIS borne, ITBIS withheld, ISR withheld,
 * tax carried to cost, the proportionality rule, excise. The entry produced on approval used none
 * of it: it debited expense or inventory for each line's total and credited payables for the
 * document total. So a bill with tax did not balance and the entry was rejected — silently, because
 * it was posted from an `@OnEvent` handler whose `.catch` only logged, leaving the bill marked open
 * with nothing in the ledger behind it. And the 606 would report withholdings the books never
 * recognised as a liability.
 *
 * Approval now posts synchronously, in the request, with the tax and withholding lines the document
 * describes.
 */
@Injectable()
export class AccountsPayableService {
  private readonly logger = new Logger(AccountsPayableService.name);

  constructor(
    @InjectRepository(VendorBill)
    private readonly vendorBillRepository: Repository<VendorBill>,
    private readonly orgSettings: OrgSettingsService,
    private readonly journalEntriesService: AccountingPostingPort,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    private readonly afterCommit: AfterCommit,
    private readonly workflowsService: WorkflowsService,
    private readonly budgetControl: BudgetControlRegistry,
    private readonly exchangeRates: ExchangeRates,
    /**
     * The general ledger's own view of what is owed, so the ageing can be tied to its control
     * account on the page instead of by somebody exporting both and subtracting.
     */
    private readonly balances: AccountBalancesService,
    /** A bill's lines, tax, withholdings and total: the same for the bill, its correction and the form's preview. */
    private readonly figures: VendorBillFiguresService,
    /** The ledger's narrative, in the language the books are kept in. */
    private readonly narrative: LedgerNarrativeService,
    /**
     * Goods in and out in the bill's own transaction (AP-05): the same port a purchase-order
     * receipt uses, so stock, average cost and kardex move with the entry or not at all.
     */
    private readonly goodsReceipt: GoodsReceiptPort,
    /** The unit each line is billed in, and the stock units one of it holds (INV-14). */
    private readonly units: UnitConversionPort,
    /** The document the company issues itself for a purchase, where the supplier issues none (QA-01). */
    private readonly selfIssued: SelfIssuedBillsService,
    /** Whether the company refused the document a bill is entered from (QA-16). */
    private readonly answers: ReceivedDocumentAnswerRegistry,
  ) {}

  /**
   * The payables control account's balance in the general ledger, as a positive amount owed.
   *
   * Balances are signed `debit − credit`, and a liability is a credit balance, so the ledger's
   * figure is negative; the ageing states what is owed, so the sign is flipped once, here.
   */
  private async payablesControlBalance(
    organizationId: string,
    settings: OrganizationSettings | null,
    asOfDate: string,
  ): Promise<number> {
    const accountId =
      (await this.resolveAccount(
        this.dataSource.manager,
        organizationId,
        AccountRole.ACCOUNTS_PAYABLE,
        settings?.defaultAccountsPayableId,
      )) ?? null;
    if (!accountId) return 0;

    const ledger = await this.dataSource.manager.findOneBy(Ledger, {
      organizationId,
      isDefault: true,
    });
    if (!ledger) return 0;

    const signed = await this.balances.balanceOf(accountId, {
      organizationId,
      ledgerId: ledger.id,
      asOf: asOfDate,
    });
    return roundAmount(-signed);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Recording
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * The checks {@link create} makes on who the bill is from and which comprobante it is, WITHOUT
   * writing: the supplier exists, the NCF is well formed and not already recorded for them. An
   * import validates every row with this before it commits any, so a file is refused whole rather
   * than half imported.
   */
  async assertImportable(dto: CreateVendorBillDto, organizationId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const supplier = await manager.findOne(Supplier, {
        where: { id: dto.vendorId, organizationId },
        select: ['id', 'name', 'taxId'],
      });
      if (!supplier) throw new NotFoundError('accounts_payable.supplier_id_not_found', { id: dto.vendorId });
      await this.assertFiscalIdentity(manager, organizationId, dto.supplierFiscalNumber, supplier, { issuedElsewhere: dto.issuedElsewhere, date: dto.date });
    });
  }

  async create(
    dto: CreateVendorBillDto,
    organizationId: string,
    actorUserId: string | null = null,
  ): Promise<VendorBill> {
    const { attachmentIds, allowPossibleDuplicate, issuedElsewhere, ...billFields } = dto;
    return this.dataSource.transaction(async (manager) => {
      const baseCurrency = await organizationBaseCurrency(manager, organizationId);

      // The supplier's commercial terms (audit 2026-11-07, CMP-17): a blocked supplier is not
      // billed; its currency, credit days and default expense account fill what the bill omits.
      const terms = await manager.findOne(Supplier, {
        where: { id: dto.vendorId, organizationId },
        select: ['id', 'name', 'status', 'blockedReason', 'currencyCode', 'paymentTermDays', 'defaultExpenseAccountId'],
      });
      if (!terms) throw new NotFoundError('accounts_payable.supplier_id_not_found', { id: dto.vendorId });
      if (terms.status === SupplierStatus.BLOCKED) {
        throw new ConflictError('accounts_payable.supplier_blocked', { supplier: terms.name, reason: terms.blockedReason ?? '' });
      }
      const currencyCode = (dto.currencyCode ?? terms.currencyCode ?? baseCurrency).toUpperCase();
      if (!dto.dueDate) {
        const due = new Date(`${toIsoDate(dto.date)}T00:00:00.000Z`);
        due.setUTCDate(due.getUTCDate() + (terms.paymentTermDays ?? 0));
        billFields.dueDate = due.toISOString().slice(0, 10);
      }

      const country = await this.countryOf(manager, organizationId);
      const selfIssuedDocumentType = dto.selfIssuedDocumentType?.trim().toUpperCase() || null;
      const supplier = await manager.findOne(Supplier, {
        where: { id: dto.vendorId, organizationId },
        select: ['id', 'name', 'taxpayerType', 'taxRegime', 'country', 'taxId'],
      });
      if (!supplier) {
        throw new NotFoundError('accounts_payable.supplier_id_not_found', { id: dto.vendorId });
      }
      const supplierFiscalNumber = await this.assertFiscalIdentity(manager, organizationId, dto.supplierFiscalNumber, supplier, { issuedElsewhere, date: dto.date });
      // A draft may still be missing an answer the authority wants; a key it never asks for is not.
      const fiscalAttributes = await this.purchaseAttributes(manager, organizationId, dto.fiscalAttributes, { required: false });
      await this.assertPurchaseOrderLinks(manager, organizationId, dto, dto.lines);

      // Every figure is the server's: the lines' totals, the tax, what is withheld and the total. A
      // bill that states its own is held against them, and says why where they differ.
      const figures = await this.figures.compute(manager, organizationId, {
        country,
        date: toIsoDate(dto.date),
        currencyCode,
        baseCurrency,
        supplier,
        selfIssuedDocumentType,
        supplierFiscalNumber,
        fiscalAttributes,
        lines: statedLines(dto.lines, terms.defaultExpenseAccountId),
        exciseAmount: dto.exciseAmount ?? 0,
        otherTaxes: dto.otherTaxes ?? 0,
        serviceCharge: dto.serviceCharge ?? 0,
        statedTaxAmount: dto.taxAmount ?? undefined,
        taxOverrideReason: dto.taxOverrideReason,
        statedTaxToCost: dto.taxToCost ?? undefined,
        statedTaxProportional: dto.taxProportional ?? undefined,
        statedTaxWithheld: dto.taxWithheld ?? undefined,
        statedIncomeTaxWithheld: dto.incomeTaxWithheld ?? undefined,
        withholdingOverrideReason: dto.withholdingOverrideReason,
        statedGoodsAmount: dto.goodsAmount ?? undefined,
        statedServicesAmount: dto.servicesAmount ?? undefined,
      });
      assertRecordable(figures);
      this.assertStatedTotal(dto.total, figures.total);

      const invoiceKey = await this.assertSupplierDocumentUnique(manager, organizationId, supplier, {
        supplierInvoiceNumber: dto.supplierInvoiceNumber,
        supplierFiscalNumber: supplierFiscalNumber ?? dto.supplierFiscalNumber,
        date: dto.date,
        currencyCode,
        total: figures.total,
        allowPossibleDuplicate: allowPossibleDuplicate === true,
      });

      // From the document's currency into the books', which is the direction the conversion is
      // actually needed in. The previous code fetched a base→foreign rate and multiplied by it.
      const { amount: totalInBaseCurrency, rate } = await this.exchangeRates.convertAmount(
        figures.total,
        currencyCode,
        baseCurrency,
        dto.date,
        manager,
      );

      const bill = manager.create(VendorBill, {
        branchId: await resolveDocumentBranch(manager, organizationId, actorUserId, dto.branchId),
        ...billFields,
        selfIssuedDocumentType,
        issuedElsewhere: issuedElsewhere === true,
        supplierFiscalNumber: supplierFiscalNumber ?? dto.supplierFiscalNumber ?? null,
        supplierInvoiceNumber: dto.supplierInvoiceNumber?.trim() || null,
        supplierInvoiceKey: invoiceKey,
        organizationId,
        ...recordedFigures(figures),
        // Each line's unit, frozen with the stock units one of it holds — once the figures have
        // checked that every product named is the company's (INV-14).
        lines: await this.measureLines(manager, organizationId, figures.lines),
        balance: figures.total,
        status: VendorBillStatus.DRAFT,
        currencyCode,
        exchangeRate: rate,
        totalInBaseCurrency,
        taxOverrideReason: dto.taxOverrideReason?.trim() || null,
      });

      // Backed by a document of the company's own: it has to be able to carry this bill (QA-01).
      this.selfIssued.assertDocumentable(country, bill, supplier);

      const saved = await manager.save(bill);
      await this.claimAttachments(manager, organizationId, saved.id, attachmentIds ?? []);
      // A bill entered from a document the AI read says so, field by field (kept or corrected).
      await recordCapturedRecord(manager, {
        organizationId,
        entityType: 'vendor_bill',
        entityId: saved.id,
        attachmentIds: attachmentIds ?? [],
        saved: { ...saved, vendorId: dto.vendorId },
        userId: actorUserId,
      });
      this.logger.log(`Factura de proveedor ${saved.id} registrada en borrador.`);
      return saved;
    });
  }

  /**
   * Give a bill the supplier's documents staged while it was entered. Only this tenant's files that
   * no bill has claimed: an id from another tenant is invisible, and a file already on a bill cannot
   * be moved by naming it.
   */
  async claimAttachments(
    manager: EntityManager,
    organizationId: string,
    vendorBillId: string,
    attachmentIds: string[],
  ): Promise<void> {
    const unique = [...new Set(attachmentIds)];
    if (!unique.length) return;
    const staged = await manager.find(VendorBillAttachment, {
      where: { organizationId, id: In(unique), vendorBillId: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (staged.length !== unique.length) {
      throw new BadRequestError('accounts_payable.attachment_not_available');
    }
    await manager.update(VendorBillAttachment, { organizationId, id: In(unique) }, { vendorBillId });
  }

  /**
   * A Dominican NCF is checked as the DGII will check it, and the normalised number is returned.
   *
   *  - **Shape and type.** `B` + type + 8 digits or `E` + type + 10, of a type the DGII defines. A
   *    malformed number cannot be filed in the 606, so it is refused here rather than at month end.
   *  - **The supplier's identity (QA B-02).** The 606 reports the purchase against the supplier's
   *    RNC or cédula, and the DGII rejects a line without one — checked by algorithm, since a
   *    mistyped RNC fails just the same. Not for the comprobantes the company issues itself for a
   *    counterparty that has none: minor expenses (B13/E43) and payments abroad (B17/E47).
   *  - **Once per supplier.** An NCF is unique for its issuer; the same one on two live bills is
   *    the same purchase recorded twice (or a typo that will collide in the 606).
   *
   * Outside the Dominican Republic the field is not a DGII comprobante and nothing here applies.
   */
  /**
   * Where the market's authority numbers the supplier's document, a purchase from a supplier that
   * authority knows is backed by that document, or it cannot be reported nor its tax deducted (QA
   * R3-A04): a bill posted without one took the tax as a credit and the return then refused to
   * generate, with no way to repair it. A supplier the authority does not know is covered by the
   * document the company issues itself.
   */
  private async assertSupplierDocumentPresent(
    manager: EntityManager,
    organizationId: string,
    bill: Pick<VendorBill, 'supplierFiscalNumber' | 'selfIssuedDocumentType'> & { vendor?: Pick<Supplier, 'name' | 'taxId'> | null },
  ): Promise<void> {
    // Backed by a document of the company's own, whose number is drawn when the bill is posted.
    if (bill.supplierFiscalNumber?.trim() || bill.selfIssuedDocumentType) return;
    const country = await this.countryOf(manager, organizationId);
    if (!marketFor(country).purchases.supplierFiscalNumber) return;
    if (bill.vendor?.taxId && validateTaxId(country ?? '', bill.vendor.taxId)) {
      throw new BadRequestError('accounts_payable.supplier_document_required_for_registered_supplier', {
        supplier: bill.vendor.name,
        authority: fiscalAuthorityOf(country),
      });
    }
  }

  /**
   * Answer, on a bill already posted, what this market's authority asks about the purchase — the
   * repair a purchases return needs when whoever entered the bill was not the person who classifies
   * it. Every answer the market asks for must be there, because the return reads them all.
   *
   * The bill's figures are not editable here: only what the authority asks about the purchase.
   */
  async recordFiscalAttributes(
    billId: string,
    organizationId: string,
    values: Record<string, unknown>,
  ): Promise<VendorBill> {
    return this.dataSource.transaction(async (manager) => {
      const bill = await manager.findOne(VendorBill, {
        where: { id: billId, organizationId },
        lock: { mode: 'pessimistic_write', tables: ['vendor_bills'] },
      });
      if (!bill) throw new NotFoundError('accounts_payable.vendor_bill_id_not_found', { id: billId });
      if ([VendorBillStatus.VOID, VendorBillStatus.REJECTED].includes(bill.status)) {
        throw new BadRequestError('accounts_payable.purchase_attributes_not_on_closed_bill');
      }
      bill.fiscalAttributes = await this.purchaseAttributes(manager, organizationId, values, { required: true });
      return manager.save(VendorBill, bill);
    });
  }

  /**
   * Record the supplier's fiscal document number on a bill already posted without one — the repair
   * a purchases return asks for (QA R3-A04). Only when the bill has none: a recorded document is
   * corrected by voiding the bill, not by overwriting what was declared. The same checks as at entry.
   */
  async recordSupplierFiscalNumber(billId: string, organizationId: string, raw: string, issuedElsewhere = false): Promise<VendorBill> {
    return this.dataSource.transaction(async (manager) => {
      const bill = await manager.findOne(VendorBill, {
        where: { id: billId, organizationId },
        relations: ['vendor'],
        lock: { mode: 'pessimistic_write', tables: ['vendor_bills'] },
      });
      if (!bill) {
        throw new NotFoundError('accounts_payable.vendor_bill_id_not_found', { id: billId });
      }
      if ([VendorBillStatus.DRAFT, VendorBillStatus.VOID, VendorBillStatus.REJECTED].includes(bill.status)) {
        throw new BadRequestError('accounts_payable.supplier_document_record_only_posted_bills');
      }
      if (bill.supplierFiscalNumber?.trim()) {
        throw new ConflictError('accounts_payable.supplier_document_already_recorded_on_bill', { document: bill.supplierFiscalNumber });
      }
      // A bill posted without a document cannot be given one of the company's own afterwards: what is
      // recorded here is a document already issued, by the supplier or with another system.
      const normalized = await this.assertFiscalIdentity(manager, organizationId, raw, bill.vendor, { billId: bill.id, issuedElsewhere, date: bill.date });
      bill.supplierFiscalNumber = normalized ?? raw.trim();
      bill.issuedElsewhere = issuedElsewhere;
      return manager.save(VendorBill, bill);
    });
  }

  /**
   * The number on the supplier's document, checked by the rule of the company's own market, and
   * recorded once.
   *
   * The check used to be `if (dominican) { …the DGII's shape… } else { uppercase and strip }`: only
   * one market's documents were verified, and the message named the NCF to a Mexican or Brazilian
   * tenant. Each market's rule is its own (`MarketPurchases.receivedDocument`), including the
   * honest answer «this number has no published shape the product checks».
   */
  private async countryOf(manager: EntityManager, organizationId: string): Promise<string | null> {
    const [organization]: Array<{ country: string | null }> = await manager.query('SELECT country FROM organizations WHERE id = $1', [organizationId]);
    return (organization?.country ?? '').toUpperCase() || null;
  }

  private async assertFiscalIdentity(
    manager: EntityManager,
    organizationId: string,
    raw: string | null | undefined,
    supplier: Pick<Supplier, 'name' | 'taxId'> & { id?: string } | null | undefined,
    { billId = null, issuedElsewhere = false, date }: { billId?: string | null; issuedElsewhere?: boolean; date?: Date | string } = {},
  ): Promise<string | null> {
    if (!raw?.trim()) return null;
    const country = await this.countryOf(manager, organizationId);
    const authority = fiscalAuthorityOf(country);

    const checked = checkReceivedDocument(country, raw);
    if (checked.status === 'invalid') {
      throw supplierDocumentRefused(country, raw, checked);
    }
    // The number of a document the company issues itself, typed as if somebody else had: nothing would
    // sign it or send it, and the purchase would be reported as backed by a document that does not
    // exist (QA-01). It is issued from the bill, unless it was issued already with another system.
    if (!issuedElsewhere && selfIssuedDocumentFor(country, checked.type)) {
      throw new BadRequestError('accounts_payable.self_issued_document_typed', {
        document: checked.normalized ?? raw.trim(),
        type: checked.type,
        authority,
      });
    }
    if (!issuedElsewhere && checked.type && country && date) {
      await this.selfIssued.assertPaperNumber(manager, {
        organizationId,
        countryCode: country,
        documentType: checked.type,
        date: toIsoDate(date),
        document: checked.normalized ?? raw.trim(),
      });
    }
    // A document the authority issues in the supplier's name cannot be filed for a supplier the
    // company has not identified — and some are self-issued precisely because the counterparty has
    // no local identifier (a Dominican B13 for a minor expense, a B17 for a payment abroad).
    if (checked.requiresSupplierTaxId && !(supplier?.taxId && validateTaxId(country ?? '', supplier.taxId))) {
      throw new BadRequestError('accounts_payable.supplier_document_requires_supplier_tax_id', {
        supplier: supplier?.name ?? '',
        document: checked.normalized ?? raw.trim(),
        authority,
      });
    }
    const normalized = checked.normalized ?? raw.trim();

    // One live bill per (issuer TAX ID, document number) — not per supplier record (audit
    // 2026-11-07, CMP-03): two supplier records with the same tax id used to let the same document
    // in twice, and the purchases return reported one purchase twice.
    // `UQ_vendor_bills_issuer_fiscal_number` enforces the same rule in the database; this check is
    // what turns it into a readable 409 before the insert.
    const issuerKey = documentKey(supplier?.taxId);
    // Upper-cased here as the database trigger upper-cases the stored key: a market that keeps the
    // number as printed can hand back mixed case, and a case-sensitive comparison would miss the
    // duplicate this check exists to find.
    const numberKey = documentKey(normalized);
    if (supplier?.id || issuerKey) {
      // Two people saving the same bill at once must not both pass the check: the second waits for
      // the first's transaction, then sees its row. So does whoever refuses the document meanwhile.
      await lockSupplierDocument(manager, organizationId, issuerKey || (supplier?.id as string), numberKey);
      const [duplicate] = await manager.query(
        `SELECT b."id" FROM "vendor_bills" b
          WHERE b."organization_id" = $1
            AND (CASE WHEN $2::text <> '' THEN b."issuer_tax_key" = $2 ELSE b."vendor_id" = $3::uuid END)
            AND b."supplier_fiscal_key" = $4
            AND b."status" NOT IN ('VOID', 'REJECTED')
            AND ($5::uuid IS NULL OR b."id" <> $5::uuid)
          LIMIT 1`,
        [organizationId, issuerKey, supplier?.id ?? null, numberKey, billId],
      );
      if (duplicate) {
        throw new ConflictError('accounts_payable.supplier_document_already_recorded', {
          document: normalized,
          supplier: supplier?.name ?? '',
        });
      }
      // A document the company told its supplier it does not accept is not its purchase: the supplier
      // annuls it with a credit note and issues another. Recording it as well would claim its tax and
      // state a conformity that was denied (QA-16).
      if (issuerKey && (await this.answers.refused(manager, organizationId, { issuerTaxId: issuerKey, documentNumber: numberKey }))) {
        throw new ConflictError('accounts_payable.supplier_document_refused_by_company', { document: normalized, authority });
      }
    }
    // Stored in the market's canonical form where it has one; as typed where the market keeps the
    // number as printed, because there is no canonical form to store.
    return checked.status === 'unverified' ? null : normalized;
  }

  /**
   * What this market's authority asks about the purchase, checked against the market's own schema
   * and kept to the keys it asks for (`MarketPurchases.fiscalAttributes`).
   *
   * These were three columns of DGII codes on every purchase of every market, and a market that
   * asks for something else had nowhere to put it.
   */
  private async purchaseAttributes(
    manager: EntityManager,
    organizationId: string,
    values: Record<string, unknown> | undefined,
    { required }: { required: boolean },
  ): Promise<Record<string, string>> {
    const [organization] = await manager.query('SELECT country FROM organizations WHERE id = $1', [organizationId]);
    const country = (organization?.country ?? '').toUpperCase() || null;
    const stated = values ?? {};
    // An answer may still be missing while whoever enters the bill is not the person who classifies
    // it — that happens at month end, and {@link recordFiscalAttributes} is how it is answered then.
    // What never waits is a key the market does not ask for: nothing arbitrary reaches the column,
    // and a field a market stopped asking for stops being accepted.
    const errors = validatePurchaseAttributes(country, stated).filter((error) => required || error.reason !== 'required');
    if (errors.length > 0) {
      throw new BadRequestError('accounts_payable.purchase_attributes_refused', {
        authority: fiscalAuthorityOf(country),
        fields: errors.map((error) => error.label).join(', '),
      });
    }
    return purchaseAttributesOf(country, stated);
  }

  /**
   * Correct a draft: any of it, its lines included, since nothing of it is in the books yet.
   *
   * What it says after the correction is checked and computed exactly as when it was entered. It
   * used not to be: a correction was merged as sent, so a draft could be left with a tax, a
   * withholding or a total no rule had produced, and with the exchange rate of a date it no longer
   * had. A figure stated as an exception stays one, with its reason, until the correction says otherwise.
   */
  async update(
    id: string,
    dto: UpdateVendorBillDto,
    organizationId: string,
    actorUserId: string | null = null,
  ): Promise<VendorBill> {
    return this.dataSource.transaction(async (manager) => {
      // The row first: a draft submitted while it is being corrected is one or the other, never both.
      await manager.query(`SELECT 1 FROM "vendor_bills" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [id, organizationId]);
      const bill = await manager.findOne(VendorBill, { where: { id, organizationId }, relations: ['lines', 'vendor'] });
      if (!bill) throw new NotFoundError('accounts_payable.vendor_bill_id_not_found', { id });
      if (bill.status !== VendorBillStatus.DRAFT) {
        throw new ForbiddenError('accounts_payable.only_invoices_draft_can_edited');
      }
      // The goods/services split follows the lines, and the withholding is resolved from it;
      // changing one without the other would report a base nothing withheld on.
      if (dto.goodsAmount !== undefined || dto.servicesAmount !== undefined) {
        throw new BadRequestError('accounts_payable.base_split_follows_lines');
      }

      const supplier = await manager.findOne(Supplier, {
        where: { id: dto.vendorId ?? bill.vendorId, organizationId },
        select: ['id', 'name', 'status', 'blockedReason', 'taxId', 'country', 'taxpayerType', 'taxRegime', 'defaultExpenseAccountId'],
      });
      if (!supplier) throw new NotFoundError('accounts_payable.supplier_id_not_found', { id: dto.vendorId ?? bill.vendorId });
      if (supplier.id !== bill.vendorId && supplier.status === SupplierStatus.BLOCKED) {
        throw new ConflictError('accounts_payable.supplier_blocked', { supplier: supplier.name, reason: supplier.blockedReason ?? '' });
      }

      const recorded = { date: toIsoDate(bill.date), currencyCode: bill.currencyCode, total: Number(bill.total) };
      await this.applyCorrection(manager, bill, dto, supplier, organizationId);
      bill.branchId = await reassignDocumentBranch(manager, organizationId, actorUserId, bill.branchId, dto.branchId);

      const country = await this.countryOf(manager, organizationId);
      const baseCurrency = await organizationBaseCurrency(manager, organizationId);
      const figures = await this.figuresOfCorrection(manager, bill, dto, supplier, { country, baseCurrency });
      assertRecordable(figures);
      this.assertStatedTotal(dto.total, figures.total);

      const { lines, ...amounts } = recordedFigures(figures);
      if (dto.lines) {
        await manager.delete(VendorBillLine, { vendorBill: { id: bill.id } });
        const measured = await this.measureLines(manager, organizationId, lines);
        bill.lines = measured.map((line) => manager.create(VendorBillLine, line));
      }
      Object.assign(bill, amounts, { balance: figures.total });
      if (recorded.date !== toIsoDate(bill.date) || recorded.currencyCode !== bill.currencyCode || recorded.total !== figures.total) {
        const converted = await this.exchangeRates.convertAmount(figures.total, bill.currencyCode, baseCurrency, toIsoDate(bill.date), manager);
        bill.exchangeRate = converted.rate;
        bill.totalInBaseCurrency = converted.amount;
      }

      this.selfIssued.assertDocumentable(country, bill, supplier);
      return manager.save(VendorBill, bill);
    });
  }

  /** What a correction says of a draft besides its figures: who, when, which document and what the authority asks. */
  private async applyCorrection(
    manager: EntityManager,
    bill: VendorBill,
    dto: UpdateVendorBillDto,
    supplier: Pick<Supplier, 'id' | 'name' | 'taxId'>,
    organizationId: string,
  ): Promise<void> {
    if (supplier.id !== bill.vendorId) {
      bill.vendorId = supplier.id;
      bill.vendor = supplier as Supplier;
    }
    if (dto.date) bill.date = dto.date;
    if (dto.dueDate) bill.dueDate = dto.dueDate;
    if (dto.currencyCode) bill.currencyCode = dto.currencyCode.toUpperCase();
    if (dto.purchaseOrderId !== undefined) bill.purchaseOrderId = dto.purchaseOrderId;
    if (dto.paymentMethodCode !== undefined) bill.paymentMethodCode = dto.paymentMethodCode;
    if (dto.modifiedSupplierFiscalNumber !== undefined) bill.modifiedSupplierFiscalNumber = dto.modifiedSupplierFiscalNumber;

    if (dto.selfIssuedDocumentType !== undefined) {
      bill.selfIssuedDocumentType = dto.selfIssuedDocumentType?.trim().toUpperCase() || null;
      // Asking for a document of the company's own takes the place of the number the draft carried.
      if (bill.selfIssuedDocumentType && dto.supplierFiscalNumber === undefined) bill.supplierFiscalNumber = null;
    }
    // Said of the number the draft carries: a new number is said it of anew.
    if (dto.issuedElsewhere !== undefined || dto.supplierFiscalNumber !== undefined) bill.issuedElsewhere = dto.issuedElsewhere === true;
    // A corrected document number (or a different supplier) is checked now, not at submission.
    if (dto.supplierFiscalNumber !== undefined || dto.vendorId !== undefined) {
      const stated = dto.supplierFiscalNumber !== undefined ? dto.supplierFiscalNumber : bill.supplierFiscalNumber;
      bill.supplierFiscalNumber =
        (await this.assertFiscalIdentity(manager, organizationId, stated, supplier, {
          billId: bill.id,
          issuedElsewhere: bill.issuedElsewhere,
          date: bill.date,
        })) ?? (stated || null);
    }
    if (dto.supplierInvoiceNumber !== undefined || dto.vendorId !== undefined) {
      const stated = dto.supplierInvoiceNumber !== undefined ? dto.supplierInvoiceNumber : bill.supplierInvoiceNumber;
      bill.supplierInvoiceNumber = stated?.trim() || null;
      bill.supplierInvoiceKey = await this.assertSupplierDocumentUnique(
        manager,
        organizationId,
        { id: bill.vendorId, name: null },
        { supplierInvoiceNumber: bill.supplierInvoiceNumber, supplierFiscalNumber: bill.supplierFiscalNumber, billId: bill.id },
      );
    }
    if (dto.fiscalAttributes !== undefined) {
      bill.fiscalAttributes = await this.purchaseAttributes(manager, organizationId, dto.fiscalAttributes, { required: false });
    }
    if (dto.lines) {
      await this.assertPurchaseOrderLinks(manager, organizationId, { purchaseOrderId: bill.purchaseOrderId ?? undefined, vendorId: bill.vendorId }, dto.lines);
    }
  }

  /**
   * The figures of a corrected draft. What the correction does not mention stays as it was: the tax
   * the supplier printed, and an exception to the withholding with its reason. A withholding that
   * followed a regime follows it again, since the supplier, the document, the date or the kind of
   * service may be what was corrected; a tax that came from the lines comes from the new ones.
   */
  private figuresOfCorrection(
    manager: EntityManager,
    bill: VendorBill,
    dto: UpdateVendorBillDto,
    supplier: Pick<Supplier, 'id' | 'taxpayerType' | 'taxRegime' | 'country' | 'taxId' | 'defaultExpenseAccountId'>,
    { country, baseCurrency }: { country: string | null; baseCurrency: string },
  ): Promise<BillFigures<RecordedLine>> {
    if (dto.taxOverrideReason !== undefined) bill.taxOverrideReason = dto.taxOverrideReason?.trim() || null;
    const exception = dto.withholdingOverrideReason !== undefined ? dto.withholdingOverrideReason?.trim() || null : bill.withholdingOverrideReason;
    // Kept only while its reason is: taking the reason away goes back to what the regimes say.
    const kept = exception && bill.withholdingOverrideReason ? bill : null;
    const lines: RecordedLine[] = dto.lines ? statedLines(dto.lines, supplier.defaultExpenseAccountId) : bill.lines;
    return this.figures.compute(manager, bill.organizationId, {
      country,
      date: toIsoDate(bill.date),
      currencyCode: bill.currencyCode,
      baseCurrency,
      supplier,
      selfIssuedDocumentType: bill.selfIssuedDocumentType ?? null,
      supplierFiscalNumber: bill.supplierFiscalNumber ?? null,
      fiscalAttributes: bill.fiscalAttributes ?? {},
      lines,
      exciseAmount: dto.exciseAmount ?? Number(bill.exciseAmount ?? 0),
      otherTaxes: dto.otherTaxes ?? Number(bill.otherTaxes ?? 0),
      serviceCharge: dto.serviceCharge ?? Number(bill.serviceCharge ?? 0),
      statedTaxAmount: dto.taxAmount ?? (dto.lines ? undefined : Number(bill.taxAmount ?? 0)),
      taxOverrideReason: bill.taxOverrideReason,
      statedTaxToCost: dto.taxToCost ?? Number(bill.taxToCost ?? 0),
      statedTaxProportional: dto.taxProportional ?? Number(bill.taxProportional ?? 0),
      statedTaxWithheld: dto.taxWithheld ?? kept?.taxWithheld,
      statedIncomeTaxWithheld: dto.incomeTaxWithheld ?? kept?.incomeTaxWithheld,
      withholdingOverrideReason: exception,
      // The split a bill was recorded with stands while its lines do: it may have been stated.
      ...(dto.lines ? {} : { statedGoodsAmount: Number(bill.goodsAmount ?? 0), statedServicesAmount: Number(bill.servicesAmount ?? 0) }),
    });
  }

  /**
   * What a bill would be recorded with, before it is: the tax its lines produce, what the law
   * withholds from that supplier and under which rule, the total and what is left to pay. The form
   * shows it while the bill is typed, and stating nothing records exactly this (QA-10, QA-11).
   *
   * Nothing is written and nothing is refused: a bill half typed is the ordinary case, and what
   * could not be recorded as stated comes back as a message about the figure it concerns.
   */
  async quote(dto: QuoteVendorBillDto, organizationId: string): Promise<VendorBillQuote> {
    const manager = this.dataSource.manager;
    const country = await this.countryOf(manager, organizationId);
    const baseCurrency = await organizationBaseCurrency(manager, organizationId);
    const supplier = dto.vendorId
      ? await manager.findOne(Supplier, {
          where: { id: dto.vendorId, organizationId },
          select: ['id', 'name', 'taxpayerType', 'taxRegime', 'country', 'taxId', 'currencyCode'],
        })
      : null;
    if (dto.vendorId && !supplier) throw new NotFoundError('accounts_payable.supplier_id_not_found', { id: dto.vendorId });

    const figures = await this.figures.compute(manager, organizationId, {
      country,
      date: toIsoDate(dto.date),
      currencyCode: (dto.currencyCode ?? supplier?.currencyCode ?? baseCurrency).toUpperCase(),
      baseCurrency,
      supplier,
      selfIssuedDocumentType: dto.selfIssuedDocumentType?.trim().toUpperCase() || null,
      supplierFiscalNumber: dto.supplierFiscalNumber?.trim() || null,
      // Kept to what the market asks for; an answer it would refuse is refused when the bill is recorded.
      fiscalAttributes: purchaseAttributesOf(country, dto.fiscalAttributes ?? {}),
      lines: dto.lines ?? [],
      exciseAmount: dto.exciseAmount ?? 0,
      otherTaxes: dto.otherTaxes ?? 0,
      serviceCharge: dto.serviceCharge ?? 0,
      statedTaxAmount: dto.taxAmount ?? undefined,
      taxOverrideReason: dto.taxOverrideReason,
      statedTaxToCost: dto.taxToCost ?? undefined,
      statedTaxProportional: dto.taxProportional ?? undefined,
      statedTaxWithheld: dto.taxWithheld ?? undefined,
      statedIncomeTaxWithheld: dto.incomeTaxWithheld ?? undefined,
      withholdingOverrideReason: dto.withholdingOverrideReason,
    });
    return {
      taxRates: figures.allowedTaxRates,
      usualTaxRate: figures.usualTaxRate,
      subtotal: figures.subtotal,
      taxAmount: figures.taxAmount,
      computedTaxAmount: figures.computedTaxAmount,
      taxToCost: figures.taxToCost,
      taxProportional: figures.taxProportional,
      creditsPurchaseTax: figures.creditsPurchaseTax,
      taxWithheld: figures.taxWithheld,
      incomeTaxWithheld: figures.incomeTaxWithheld,
      suggested: { taxWithheld: figures.resolved.taxWithheld, incomeTaxWithheld: figures.resolved.incomeTaxWithheld },
      regimes: figures.resolved.regimes.map(({ code, kind, rate, legalBasis }) => ({ code, kind, rate, legalBasis })),
      openQuestion: figures.openQuestion,
      fiscalAttributes: figures.fiscalAttributes,
      total: figures.total,
      payable: roundAmount(figures.total - figures.taxWithheld - figures.incomeTaxWithheld),
      problems: figures.problems.map(({ field, error }) => ({ field, messageKey: error.messageKey, params: error.params ?? {} })),
    };
  }

  private assertStatedTotal(stated: number | undefined | null, expected: number): void {
    if (stated === undefined || stated === null || toCents(stated) === toCents(expected)) return;
    throw new BadRequestError('accounts_payable.submitted_total_received_does_not_match', { expected, received: stated });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Approval and posting
  // ───────────────────────────────────────────────────────────────────────────

  async submitForApproval(
    billId: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<VendorBill> {
    // Announced once the bill has committed: its approvers are told about a request that exists.
    let raisedRequestId: string | null = null;
    const submitted = await this.dataSource.transaction(async (manager) => {
      // The row first: two people submitting the same draft at once must not both post it, nor draw
      // two numbers for one document.
      await manager.query(`SELECT 1 FROM "vendor_bills" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [billId, organizationId]);
      const bill = await manager.findOne(VendorBill, {
        where: { id: billId, organizationId },
        relations: ['lines', 'vendor'],
      });
      if (!bill) {
        throw new NotFoundError('accounts_payable.vendor_bill_id_not_found', {
          id: billId,
        });
      }
      if (bill.status !== VendorBillStatus.DRAFT) {
        throw new BadRequestError(
          'accounts_payable.only_draft_invoices_can_submitted_approval',
        );
      }
      // Again here: a draft's supplier and NCF can both change after it was created.
      await this.assertFiscalIdentity(manager, organizationId, bill.supplierFiscalNumber, bill.vendor, {
        billId: bill.id,
        issuedElsewhere: bill.issuedElsewhere,
        date: bill.date,
      });
      await this.assertSupplierDocumentPresent(manager, organizationId, bill);
      this.selfIssued.assertDocumentable(await this.countryOf(manager, organizationId), bill, bill.vendor);

      // Three-way match (audit 2026-11-07, CMP-01): a bill that charges for goods not received, or
      // at a price outside the order's tolerance, is HELD — not posted, not payable — instead of
      // booked with no exception. Stock it would bring in has not arrived; a price nobody agreed
      // is not owed. Release is someone else's decision, recorded with its reason.
      if (!bill.matchReleasedAt) {
        const exceptions = await this.threeWayMatchExceptions(manager, organizationId, bill);
        if (exceptions.length > 0) {
          bill.status = VendorBillStatus.ON_HOLD;
          bill.matchExceptions = exceptions;
          bill.matchHeldBy = actorUserId;
          return manager.save(bill);
        }
      }

      for (const line of bill.lines) {
        if (!line.expenseAccountId) continue;
        // In this transaction, so a concurrent posting cannot slip between the check and the bill.
        await this.budgetControl.enforce(
          manager,
          organizationId,
          { accountId: line.expenseAccountId, amount: line.total, date: toIsoDate(bill.date) },
          { refusalKey: 'accounts_payable.budget_control_failed_message', source: 'vendor_bill', actorUserId },
        );
      }

      const approvalRequest = await this.workflowsService.startApprovalProcess(
        organizationId,
        bill.id,
        DocumentTypeForApproval.VENDOR_BILL,
        bill.totalInBaseCurrency,
        // Who submitted it, so the same person cannot also approve it.
        actorUserId,
        manager,
      );

      if (approvalRequest) {
        // Nobody is asked to approve a bill whose document could not then be issued.
        await this.selfIssued.rehearse(manager, bill);
        raisedRequestId = approvalRequest.id;
        bill.status = VendorBillStatus.PENDING_APPROVAL;
        bill.approvalRequestId = approvalRequest.id;
        return manager.save(bill);
      }

      // No policy applies, so it is approved on submission — and posted here, in this transaction,
      // rather than announced to an event handler that swallowed its own failures.
      return this.postApprovedBill(manager, bill, organizationId, actorUserId);
    });
    if (raisedRequestId) await this.workflowsService.announcePending(raisedRequestId);
    return submitted;
  }

  /**
   * Post an approved bill to the ledger.
   *
   * The entry, in full:
   *
   * ```
   *   Dr  expense / inventory        per line, net of tax
   *   Dr  expense                    non-deductible tax carried to cost
   *   Dr  tax receivable             deductible tax borne on the purchase
   *   Dr  expense (other levies)     excise and other taxes
   *       Cr  withholding payable    tax and income tax withheld from the supplier
   *       Cr  service charge payable legally mandated tip, which is never revenue or expense
   *       Cr  accounts payable       what the supplier is actually owed
   * ```
   */
  async postApprovedBill(
    manager: EntityManager,
    bill: VendorBill,
    organizationId: string,
    actorUserId: string | null,
  ): Promise<VendorBill> {
    const settings = await manager.findOneBy(OrganizationSettings, { organizationId });
    if (!settings?.defaultAccountsPayableId) {
      throw new BadRequestError('accounts_payable.default_payable_account_not_configured');
    }

    const ledger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
    if (!ledger) {
      throw new BadRequestError(
        'accounts_payable.no_default_ledger_has_configured_organization',
      );
    }

    const purchaseJournal = await manager.findOneBy(Journal, {
      organizationId,
      code: 'COMPRAS',
    });
    if (!purchaseJournal) {
      throw new BadRequestError('accounts_payable.purchases_journal_compras_not_found');
    }

    await this.holdGoodsOf(bill, manager);
    // The document the company issues for the purchase, where it is one: numbered here, so the entry
    // names it, and sent once all of this commits. Refused, nothing of it happens (QA-01).
    await this.selfIssued.issue(manager, bill);

    const lines: CreateJournalEntryLineDto[] = [];
    const debit = (accountId: string, amount: number, description: LedgerText | string) => {
      if (toCents(amount) === 0) return;
      lines.push({
        accountId,
        debit: amount,
        credit: 0,
        ...described(description),
        valuations: [{ ledgerId: ledger.id, debit: amount, credit: 0 }],
      });
    };
    const credit = (accountId: string, amount: number, description: LedgerText | string, supplierId?: string) => {
      if (toCents(amount) === 0) return;
      lines.push({
        accountId,
        debit: 0,
        credit: amount,
        supplierId,
        ...described(description),
        valuations: [{ ledgerId: ledger.id, debit: 0, credit: amount }],
      });
    };
    /** A difference that can go either way: a debit when positive, a credit when negative. */
    const signed = (accountId: string, amount: number, description: LedgerText | string) =>
      amount >= 0 ? debit(accountId, amount, description) : credit(accountId, -amount, description);
    const rate = Number(bill.exchangeRate) > 0 ? Number(bill.exchangeRate) : 1;

    //  El relato del asiento en el idioma de los libros del inquilino. Eran literales castellanos,
    //  de modo que un inquilino que compra y factura en inglés leía su propio mayor en castellano.
    const words = await this.narrative.describeAll(manager, organizationId, {
      deductibleTax: { key: 'ledger.purchase.deductible_tax' },
      taxToCost: { key: 'ledger.purchase.non_deductible_tax' },
      exciseTax: { key: 'ledger.purchase.excise_and_other' },
      withheld: { key: 'ledger.purchase.withheld_for_authority' },
      serviceCharge: { key: 'ledger.purchase.service_charge_payable' },
      payable: {
        key: 'ledger.purchase.payable',
        params: { supplier: bill.vendor?.name ?? bill.vendorId },
      },
      entry: {
        key: 'ledger.purchase.bill',
        // Without an NCF the bill has no number of its own; it was described by eight characters of
        // its database id. The supplier and the date say which bill it is.
        params: { number: bill.supplierFiscalNumber ?? `${bill.vendor?.name ?? ''} ${toIsoDate(bill.date)}`.trim() },
      },
    });

    for (const line of bill.lines) {
      if (line.productId) {
        if (!settings.defaultInventoryId) {
          throw new BadRequestError(
            'accounts_payable.default_inventory_account_not_configured',
          );
        }
        const goodsLine = await this.narrative.describe(
          manager,
          organizationId,
          'ledger.purchase.goods_line',
          { product: line.product },
        );
        // Three-way match (QA C-07). The part of this line that was already RECEIVED against its
        // purchase order is already in inventory — the receipt debited it and credited GRNI — so
        // here it clears GRNI at the value it was received at. Only the remainder (goods the bill
        // itself brings in, and any difference between the billed and the agreed price) debits
        // inventory. Without this, receiving and then billing the same goods counted them twice.
        const matched = await this.matchAgainstReceipts(manager, bill.organizationId, line, bill.exchangeRate);
        // The part matched against a receipt clears GRNI at the value it was RECEIVED at — all of
        // it, whatever the invoice says. It used to be capped at the line total, so an invoice
        // cheaper than the order left a residue in GRNI that nothing would ever clear.
        const billedMatched = roundAmount(Number(line.unitPrice) * matched.grniQuantity);
        if (matched.grniAmount > 0) {
          if (!settings.defaultGoodsReceivedNotInvoicedAccountId) {
            throw new BadRequestError('accounts_payable.grni_account_not_configured');
          }
          debit(settings.defaultGoodsReceivedNotInvoicedAccountId, matched.grniAmount, goodsLine);
        }
        // What the bill itself brings in, at the bill's price; stock moves for it below.
        debit(settings.defaultInventoryId, roundAmount(line.total - billedMatched), goodsLine);

        // The invoice priced the received goods differently from the order (AP-05). The share of
        // those goods still on the shelf takes the difference into its average cost, and so into
        // inventory; the share already sold went out at the old cost, so its part is cost of
        // sales. Booking all of it to inventory, as before, left the account describing a value
        // the kardex never held.
        const priceDifference = roundAmount(billedMatched - matched.grniAmount);
        if (toCents(priceDifference) !== 0) {
          const [{ absorbed, units }] = await this.goodsReceipt.absorbReceivedCostDifferences(manager, organizationId, [
            {
              productId: line.productId,
              quantity: matched.grniQuantity,
              amount: roundAmount(priceDifference * rate),
              stockFactor: Number(line.stockFactor) || 1,
            },
          ]);
          const toInventory = roundAmount(absorbed / rate);
          const toCostOfSales = roundAmount(priceDifference - toInventory);
          line.receivedCostAbsorbed = absorbed;
          line.receivedCostUnits = units;
          await manager.update(VendorBillLine, { id: line.id }, { receivedCostAbsorbed: absorbed, receivedCostUnits: units });
          signed(settings.defaultInventoryId, toInventory, goodsLine);
          if (toCents(toCostOfSales) !== 0) {
            if (!settings.defaultCostOfGoodsSoldId) {
              throw new BadRequestError('accounts_payable.cost_of_sales_account_not_configured');
            }
            signed(settings.defaultCostOfGoodsSoldId, toCostOfSales, goodsLine);
          }
        }
      } else {
        if (!line.expenseAccountId) {
          throw new BadRequestError(
            'accounts_payable.line_product_not_inventory_item_requires',
            { product: line.product },
          );
        }
        debit(line.expenseAccountId, line.total, line.product);
      }
    }

    // Deductible tax is an asset — a credit against the tax return. Non-deductible tax and the
    // proportionality remainder are cost, and go wherever the first expense line went, because
    // that is the activity that bore them.
    const costBearingAccountId =
      bill.lines.find((line) => line.expenseAccountId)?.expenseAccountId ??
      settings.defaultInventoryId;
    const deductibleTax = roundAmount(
      bill.taxAmount - bill.taxToCost - bill.taxProportional,
    );

    if (toCents(deductibleTax) !== 0) {
      const taxReceivableId = await this.resolveAccount(
        manager,
        organizationId,
        AccountRole.TAX_RECEIVABLE,
        settings.defaultPurchaseTaxId,
      );
      if (!taxReceivableId) {
        throw new BadRequestError('accounts_payable.no_purchase_tax_account_configured_bill');
      }
      debit(taxReceivableId, deductibleTax, words.deductibleTax);
    }

    if (costBearingAccountId) {
      debit(
        costBearingAccountId,
        roundAmount(bill.taxToCost + bill.taxProportional),
        words.taxToCost,
      );
      debit(
        costBearingAccountId,
        roundAmount(bill.exciseAmount + bill.otherTaxes),
        words.exciseTax,
      );
    }

    const totalWithheld = roundAmount(bill.taxWithheld + bill.incomeTaxWithheld);
    if (toCents(totalWithheld) !== 0) {
      const withholdingPayableId = await this.resolveAccount(
        manager,
        organizationId,
        AccountRole.WITHHOLDING_PAYABLE,
        settings.defaultTaxWithheldPayableId,
      );
      if (!withholdingPayableId) {
        throw new BadRequestError('accounts_payable.no_withholding_payable_account_configured_document');
      }
      credit(withholdingPayableId, totalWithheld, words.withheld);
    }

    if (toCents(bill.serviceCharge) !== 0 && settings.defaultServiceChargePayableId) {
      credit(
        settings.defaultServiceChargePayableId,
        bill.serviceCharge,
        words.serviceCharge,
      );
    }

    // What the supplier is actually owed: the document total less anything withheld from them.
    const payable = roundAmount(bill.total - totalWithheld);
    credit(settings.defaultAccountsPayableId, payable, words.payable, bill.vendorId);

    const entry = await this.journalEntriesService.createWithManager(
      manager,
      {
        date: toIsoDate(bill.date),
        ...described(words.entry),
        journalId: purchaseJournal.id,
        lines,
        currencyCode: bill.currencyCode,
        exchangeRate: bill.currencyCode === undefined ? undefined : bill.exchangeRate,
      } as CreateJournalEntryDto,
      organizationId,
      { actorUserId, module: ModuleSlug.AP, systemReason: 'vendor-bill-approved', source: { type: 'VENDOR_BILL', id: bill.id } },
    );

    // Goods received, in THIS transaction (AP-05). The ledger debited the inventory account above;
    // the stock has to move with it or the two describe different warehouses. It used to move
    // after commit, from an event handler whose failure was a log line — leaving an entry with no
    // stock behind it. Only what the bill itself brings in moves: the part matched against a
    // receipt is already on the shelf.
    const reference = vendorBillName(bill);
    const billLinesForInventory = bill.lines
      .map((line) => ({
        productId: line.productId,
        quantity: roundQuantity(line.quantity - (line.grniQuantity ?? 0)),
        unitCost: roundAmount(Number(line.unitPrice) * rate),
        stockFactor: Number(line.stockFactor) || 1,
        lots: line.lots ?? null,
        reference,
      }))
      .filter((line) => line.productId && line.quantity > 0);
    if (billLinesForInventory.length) {
      const receipt = await this.goodsReceipt.receiveGoods(
        manager,
        organizationId,
        {
          reference,
          sourceType: 'vendor_bill',
          sourceId: bill.id,
          date: toIsoDate(bill.date),
          // The bill's own entry values the goods; the receipt must not book them a second time.
          post: false,
          place: { branchId: bill.branchId ?? null },
          lines: billLinesForInventory.map((line) => ({
            productId: line.productId as string,
            quantity: line.quantity,
            unitCost: line.unitCost,
            description: reference,
            // In the unit billed; Inventory counts it in stock units (INV-14).
            stockFactor: line.stockFactor,
            // The lots the bill brings in, in the unit billed (V4).
            lots: line.lots,
          })),
        },
        actorUserId,
      );
      bill.receiptWarehouseId = receipt.warehouseId;
    }

    bill.status = VendorBillStatus.OPEN;
    bill.balance = payable;
    bill.journalEntryId = entry.id;
    const saved = await manager.save(bill);

    this.logger.log(
      `Factura ${bill.id} aprobada y contabilizada en el asiento ${entry.entryNumber}.`,
    );
    const postedPayload: VendorBillPostedEvent = {
      billId: bill.id,
      organizationId,
      journalEntryId: entry.id,
      branchId: bill.branchId,
      lines: billLinesForInventory,
    };
    // The business fact, for whoever reacts to it (the workflow engine). Stock does not hang on it.
    await this.afterCommit.runAfterCommit(
      manager,
      `vendor-bill-posted:${bill.id}`,
      () => Promise.resolve(this.eventEmitter.emit(BUSINESS_EVENTS.VENDOR_BILL_POSTED, postedPayload)),
    );
    return saved;
  }

  /**
   * A bill that names a purchase order must match it: same supplier, lines from that order, and the
   * product of each line the product that was ordered. Lines naming an order line pick up the order
   * when the header did not name it.
   */
  /**
   * One live bill per supplier document (AP-03), in every country.
   *
   * With the supplier's number: no other live bill of the same supplier may carry it (compared
   * through `supplierInvoiceKey`, so "FAC-0123" and "fac 123" are the same document). The unique
   * index `UQ_vendor_bills_supplier_invoice` is the backstop; this answers first with a message.
   *
   * With neither that number nor an NCF there is nothing that identifies the document, so a live
   * bill of the same supplier, date, currency and total is taken for the same one — the double
   * click, the second person entering the same paper — unless the person confirms it is not.
   *
   * Returns the key to store.
   */
  private async assertSupplierDocumentUnique(
    manager: EntityManager,
    organizationId: string,
    supplier: { id: string; name?: string | null },
    document: {
      supplierInvoiceNumber?: string | null;
      supplierFiscalNumber?: string | null;
      date?: string;
      currencyCode?: string;
      total?: number;
      allowPossibleDuplicate?: boolean;
      billId?: string | null;
    },
  ): Promise<string | null> {
    const key = supplierInvoiceKey(document.supplierInvoiceNumber);
    const billId = document.billId ?? null;
    if (key) {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `vendor-bill-number:${organizationId}:${supplier.id}:${key}`,
      ]);
      const [duplicate] = await manager.query(
        `SELECT "id" FROM "vendor_bills"
          WHERE "organization_id" = $1 AND "vendor_id" = $2 AND "supplier_invoice_key" = $3
            AND "status" NOT IN ('VOID', 'REJECTED')
            AND ($4::uuid IS NULL OR "id" <> $4::uuid)
          LIMIT 1`,
        [organizationId, supplier.id, key, billId],
      );
      if (duplicate) {
        throw new ConflictError('accounts_payable.supplier_invoice_already_recorded', {
          number: document.supplierInvoiceNumber?.trim() ?? '',
          supplier: supplier.name ?? '',
          id: duplicate.id,
        });
      }
      return key;
    }

    if (document.supplierFiscalNumber?.trim() || document.allowPossibleDuplicate || document.total === undefined) return null;
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `vendor-bill-unnumbered:${organizationId}:${supplier.id}:${document.date}:${document.currencyCode}:${toCents(document.total)}`,
    ]);
    const [probable] = await manager.query(
      `SELECT "id" FROM "vendor_bills"
        WHERE "organization_id" = $1 AND "vendor_id" = $2 AND "date" = $3::date
          AND "currency_code" = $4 AND "total" = $5::numeric
          AND "status" NOT IN ('VOID', 'REJECTED')
        LIMIT 1`,
      [organizationId, supplier.id, document.date, document.currencyCode, document.total],
    );
    if (probable) {
      throw new ConflictError('accounts_payable.possible_duplicate_bill', {
        supplier: supplier.name ?? '',
        date: document.date ?? '',
        total: document.total,
        id: probable.id,
      });
    }
    return null;
  }

  /**
   * The unit each bill line is in and the stock units one of it holds, frozen on the line
   * (INV-14). A line against an order line is in that line's unit — the three-way match compares
   * billed, ordered and received quantities, and they compare only in one unit — and one stating
   * another is refused. Any other line: its own unit, else the product's purchase unit, else its
   * stock unit, refused when it does not convert.
   */
  private async measureLines<L extends { productId?: string; purchaseOrderLineId?: string | null; unitOfMeasure?: string | null }>(
    manager: EntityManager,
    organizationId: string,
    lines: L[],
  ): Promise<Array<L & { unitOfMeasure: string; stockFactor: number }>> {
    // In place: the lines carry what the steps before resolved (their nature) to the save.
    const orderLineIds = lines.map((line) => line.purchaseOrderLineId).filter((id): id is string => !!id);
    const orderLines = orderLineIds.length
      ? await manager.find(PurchaseOrderLine, {
          where: { id: In(orderLineIds), organizationId },
          select: ['id', 'description', 'unitOfMeasure', 'stockFactor'],
        })
      : [];
    const byId = new Map(orderLines.map((line) => [line.id, line]));
    const resolved = await this.units.resolve(
      organizationId,
      lines.map((line) => ({
        productId: line.purchaseOrderLineId && byId.has(line.purchaseOrderLineId) ? null : (line.productId ?? null),
        unitOfMeasure: line.unitOfMeasure,
        purpose: 'purchase' as const,
      })),
    );
    return lines.map((line, index) => {
      const ordered = line.purchaseOrderLineId ? byId.get(line.purchaseOrderLineId) : undefined;
      if (ordered) {
        const stated = line.unitOfMeasure?.trim().toUpperCase();
        if (stated && stated !== ordered.unitOfMeasure.toUpperCase()) {
          throw new BadRequestError('accounts_payable.purchase_order_line_unit_mismatch', {
            description: ordered.description,
            unit: stated,
            ordered: ordered.unitOfMeasure,
          });
        }
        return Object.assign(line, { unitOfMeasure: ordered.unitOfMeasure, stockFactor: Number(ordered.stockFactor) || 1 });
      }
      return Object.assign(line, { unitOfMeasure: resolved[index].unitOfMeasure, stockFactor: resolved[index].factor });
    });
  }
  private async assertPurchaseOrderLinks(
    manager: EntityManager,
    organizationId: string,
    dto: Pick<CreateVendorBillDto, 'purchaseOrderId' | 'vendorId'>,
    lines: Array<{ purchaseOrderLineId?: string; productId?: string }>,
  ): Promise<void> {
    const lineIds = lines.map((line) => line.purchaseOrderLineId).filter((id): id is string => !!id);
    if (!dto.purchaseOrderId && lineIds.length === 0) return;

    const orderLines = lineIds.length
      ? await manager.find(PurchaseOrderLine, { where: { id: In(lineIds), organizationId } })
      : [];
    if (orderLines.length !== new Set(lineIds).size) {
      throw new BadRequestError('accounts_payable.purchase_order_line_not_found');
    }
    const orderIds = new Set(orderLines.map((line) => line.orderId));
    if (dto.purchaseOrderId) orderIds.add(dto.purchaseOrderId);
    if (orderIds.size > 1) {
      throw new BadRequestError('accounts_payable.bill_spans_several_purchase_orders');
    }
    const orderId = [...orderIds][0];
    const order = await manager.findOne(PurchaseOrder, { where: { id: orderId, organizationId } });
    if (!order) throw new BadRequestError('accounts_payable.purchase_order_not_found');
    assertOrderBillable(order);
    if (order.supplierId !== dto.vendorId) {
      throw new BadRequestError('accounts_payable.purchase_order_supplier_mismatch', { order: order.number });
    }
    dto.purchaseOrderId = order.id;

    const byId = new Map(orderLines.map((line) => [line.id, line]));
    for (const line of lines) {
      if (!line.purchaseOrderLineId) continue;
      const ordered = byId.get(line.purchaseOrderLineId);
      if (!ordered) continue;
      if (ordered.productId && line.productId && ordered.productId !== line.productId) {
        throw new BadRequestError('accounts_payable.purchase_order_line_product_mismatch', {
          description: ordered.description,
        });
      }
      line.productId ??= ordered.productId ?? undefined;
    }
  }

  /**
   * The discrepancies between a bill's purchase-order lines and what was received and agreed.
   *
   * QUANTITY: the line bills more than was received and not yet billed. PRICE: its unit price, in
   * the bill's currency, departs from the order's by more than `apMatchPriceToleranceBps`. Read
   * only — nothing is advanced here; posting does that, under its own locks.
   */
  private async threeWayMatchExceptions(
    manager: EntityManager,
    organizationId: string,
    bill: VendorBill,
  ): Promise<MatchException[]> {
    const linked = (bill.lines ?? []).filter((line) => line.purchaseOrderLineId);
    if (linked.length === 0) return [];
    const settings = await manager.findOne(OrganizationSettings, {
      where: { organizationId },
      select: ['organizationId', 'apMatchPriceToleranceBps'],
    });
    const tolerance = Math.max(0, settings?.apMatchPriceToleranceBps ?? 200) / 10_000;
    const billRate = Number(bill.exchangeRate) > 0 ? Number(bill.exchangeRate) : 1;
    const exceptions: MatchException[] = [];
    for (const line of linked) {
      const orderLine = await manager
        .createQueryBuilder(PurchaseOrderLine, 'line')
        .innerJoinAndSelect('line.order', 'order')
        .where('line.id = :id', { id: line.purchaseOrderLineId })
        .andWhere('order.organizationId = :organizationId', { organizationId })
        .setLock('pessimistic_read', undefined, ['line'])
        .getOne();
      if (!orderLine) continue;
      const receivedNotBilled = Math.max(roundQuantity(orderLine.receivedQuantity - orderLine.billedQuantity), 0);
      if (Number(line.quantity) - receivedNotBilled > 0.000001) {
        exceptions.push({
          kind: 'QUANTITY',
          purchaseOrderLineId: orderLine.id,
          description: orderLine.description,
          billed: Number(line.quantity),
          expected: receivedNotBilled,
        });
      }
      const orderRate = Number(orderLine.order?.exchangeRate) > 0 ? Number(orderLine.order.exchangeRate) : 1;
      const agreed = roundAmount((Number(orderLine.unitPrice) * orderRate) / billRate);
      if (agreed > 0 && Math.abs(Number(line.unitPrice) - agreed) / agreed > tolerance + 1e-9) {
        exceptions.push({
          kind: 'PRICE',
          purchaseOrderLineId: orderLine.id,
          description: orderLine.description,
          billed: Number(line.unitPrice),
          expected: agreed,
        });
      }
    }
    return exceptions;
  }

  /**
   * Release a bill the three-way match held, and submit it (CMP-01).
   *
   * Someone other than the person who submitted it decides, and says why — a partial shipment
   * invoiced in advance by agreement, a price change accepted by purchasing. The decision and its
   * reason stay on the bill; the bill then goes through approval as if it had matched.
   */
  async releaseMatchHold(
    billId: string,
    organizationId: string,
    actorUserId: string,
    reason: string,
  ): Promise<VendorBill> {
    const submitter = await this.dataSource.transaction(async (manager) => {
      // The row alone: `FOR UPDATE` cannot be applied to the outer joins its relations produce.
      await manager.query(`SELECT 1 FROM "vendor_bills" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [billId, organizationId]);
      const bill = await manager.findOne(VendorBill, { where: { id: billId, organizationId } });
      if (!bill) throw new NotFoundError('accounts_payable.vendor_bill_id_not_found', { id: billId });
      if (bill.status !== VendorBillStatus.ON_HOLD) {
        throw new ConflictError('accounts_payable.bill_not_on_match_hold');
      }
      if (bill.matchHeldBy && bill.matchHeldBy === actorUserId) {
        throw new ForbiddenError('accounts_payable.match_hold_release_requires_another_person');
      }
      bill.matchReleasedBy = actorUserId;
      bill.matchReleasedAt = new Date();
      bill.matchReleaseReason = reason.trim();
      bill.status = VendorBillStatus.DRAFT;
      await manager.save(bill);
      return bill.matchHeldBy ?? actorUserId;
    });
    return this.submitForApproval(billId, organizationId, submitter);
  }

  /** The goods of a bill, held before its number and its entry: see `GoodsReceiptPort.holdGoods`. */
  private holdGoodsOf(bill: VendorBill, manager: EntityManager): Promise<void> {
    return this.goodsReceipt.holdGoods(manager, bill.organizationId, bill.lines.map((line) => line.productId));
  }

  /**
   * How much of a bill line clears goods already received against its order line.
   *
   * Locks the order line, takes `min(billed quantity, received − already billed)` as the matched
   * quantity, values it at the agreed price and the ORDER's rate — the value the receipt put into
   * inventory — expressed in the bill's currency, and advances the line's billed quantity. Billing
   * more than was ordered is refused: that is the exception a three-way match exists to catch.
   */
  private async matchAgainstReceipts(
    manager: EntityManager,
    organizationId: string,
    line: VendorBillLine,
    billRate: number,
  ): Promise<{ grniAmount: number; grniQuantity: number }> {
    if (!line.purchaseOrderLineId) return { grniAmount: 0, grniQuantity: 0 };
    const orderLine = await manager
      .createQueryBuilder(PurchaseOrderLine, 'line')
      .innerJoinAndSelect('line.order', 'order')
      .where('line.id = :id', { id: line.purchaseOrderLineId })
      .andWhere('order.organizationId = :organizationId', { organizationId })
      .setLock('pessimistic_write', undefined, ['line'])
      .getOne();
    if (!orderLine) return { grniAmount: 0, grniQuantity: 0 };
    // Checked again at posting: the order may have been cancelled since the bill was drafted.
    assertOrderBillable(orderLine.order);

    const billedAfter = roundQuantity(orderLine.billedQuantity + Number(line.quantity));
    if (billedAfter - orderLine.quantity > 0.000001) {
      throw new BadRequestError('accounts_payable.bill_exceeds_ordered_quantity', {
        description: orderLine.description,
        ordered: orderLine.quantity,
        billed: billedAfter,
      });
    }
    const receivedNotBilled = Math.max(roundQuantity(orderLine.receivedQuantity - orderLine.billedQuantity), 0);
    const grniQuantity = Math.min(Number(line.quantity), receivedNotBilled);

    orderLine.billedQuantity = billedAfter;
    await manager.update(PurchaseOrderLine, { id: orderLine.id }, { billedQuantity: billedAfter });
    line.grniQuantity = grniQuantity;
    await manager.update(VendorBillLine, { id: line.id }, { grniQuantity });

    if (grniQuantity <= 0) return { grniAmount: 0, grniQuantity: 0 };
    const orderRate = Number(orderLine.order?.exchangeRate) > 0 ? Number(orderLine.order.exchangeRate) : 1;
    const receivedValueInBase = grniQuantity * Number(orderLine.unitPrice) * orderRate;
    const rate = Number(billRate) > 0 ? Number(billRate) : 1;
    return { grniAmount: roundAmount(receivedValueInBase / rate), grniQuantity };
  }

  /** Undo what a posted bill advanced on its order lines, when the bill is voided. */
  private async releaseBilledQuantities(manager: EntityManager, bill: VendorBill): Promise<void> {
    for (const line of bill.lines) {
      if (!line.purchaseOrderLineId) continue;
      const orderLine = await manager.findOne(PurchaseOrderLine, {
        where: { id: line.purchaseOrderLineId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!orderLine) continue;
      await manager.update(
        PurchaseOrderLine,
        { id: orderLine.id },
        { billedQuantity: Math.max(roundQuantity(orderLine.billedQuantity - Number(line.quantity)), 0) },
      );
    }
  }

  /** An account by its operational role, falling back to the legacy settings column. */
  private resolveAccount(
    manager: EntityManager,
    organizationId: string,
    role: AccountRole,
    fallbackId: string | null | undefined,
  ): Promise<string | null> {
    return resolveAccountByRole(manager, organizationId, role, fallbackId);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Payment
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Settle one or more bills from a bank account.
   *
   * Handles what the previous implementation could not: partial settlement, early-payment
   * discounts, withholding at the moment of payment, bills in different currencies in the same run,
   * and the realised exchange difference between the rate a bill was booked at and the rate it is
   * paid at.
   */
  async payBills(
    dto: PayVendorBillsDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<PaymentBatch> {
    return this.dataSource.transaction(async (manager) => {
      const settings = await manager.findOneBy(OrganizationSettings, { organizationId });
      if (!settings?.defaultAccountsPayableId) {
        throw new BadRequestError('accounts_payable.accounts_payable_account_not_configured');
      }
      const baseCurrency = settings.baseCurrency;

      const ledger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
      if (!ledger) {
        throw new BadRequestError(
          'accounts_payable.no_default_ledger_has_configured_organization',
        );
      }

      const paymentJournal = await manager.findOneBy(Journal, {
        organizationId,
        code: 'PAGOS',
      });
      if (!paymentJournal) {
        throw new BadRequestError('accounts_payable.payments_journal_pagos_not_found');
      }

      // A real bank account, not a chart-of-accounts row: a payment that cannot say which account
      // the funds left cannot be reconciled against the statement that shows them leaving.
      const bankAccount = await manager.findOne(BankAccount, {
        where: { id: dto.bankAccountId, organizationId },
      });
      if (!bankAccount) {
        throw new BadRequestError('accounts_payable.specified_bank_account_does_not_exist');
      }
      if (!bankAccount.isActive) {
        throw new BadRequestError('accounts_payable.bank_account_name_inactive_cannot_take', {
          name: bankAccount.name,
        });
      }

      const billIds = dto.lines.map((line) => line.vendorBillId);
      // Locked in id order before their balances are read: two payers settling the same bill at
      // once must not both see it open (audit 2026-10-31, AP-04 — the step-up token only stopped a
      // single session from racing itself). By id, not `find({ lock })`: the bill's eager
      // relations load through outer joins, which PostgreSQL refuses to lock.
      await manager.query(
        `SELECT "id" FROM "vendor_bills" WHERE "id" = ANY($1::uuid[]) AND "organization_id" = $2 ORDER BY "id" FOR UPDATE`,
        [[...new Set(billIds)].sort(), organizationId],
      );
      const bills = await manager.find(VendorBill, {
        where: { id: In(billIds), organizationId },
      });
      const billsById = new Map(bills.map((bill) => [bill.id, bill]));
      // A blocked supplier is not paid (audit 2026-11-07, CMP-17), whatever was billed before.
      const blocked: Array<{ name: string; blocked_reason: string | null }> = await manager.query(
        `SELECT DISTINCT s."name", s."blocked_reason" FROM "suppliers" s JOIN "vendor_bills" b ON b."vendor_id" = s."id"
          WHERE b."id" = ANY($1::uuid[]) AND b."organization_id" = $2 AND s."status" = 'BLOCKED'`,
        [billIds, organizationId],
      );
      if (blocked.length) {
        throw new ConflictError('accounts_payable.supplier_blocked', { supplier: blocked[0].name, reason: blocked[0].blocked_reason ?? '' });
      }
      // One branch may pay for another (a head office paying every store's suppliers), but only
      // bills the payer could open: a restricted person cannot settle a branch they cannot see.
      const payerScope = await loadBranchScope(manager, organizationId, actorUserId ?? null);
      for (const bill of bills) assertDocumentInScope(payerScope, bill.branchId);

      const paymentDate = toIsoDate(dto.paymentDate);
      const batch = await manager.save(
        manager.create(PaymentBatch, {
          number: await allocateDocumentNumber(
            manager,
            organizationId,
            DOCUMENT_SEQUENCE_SCOPE.VENDOR_PAYMENT,
            'PAY',
            Number(paymentDate.slice(0, 4)),
          ),
          branchId: await resolveDocumentBranch(manager, organizationId, actorUserId, dto.branchId),
          organizationId,
          paymentDate: toIsoDate(dto.paymentDate) as unknown as Date,
          bankAccountId: dto.bankAccountId,
          reference: dto.reference ?? null,
          status: PaymentBatchStatus.PROCESSING,
          createdByUserId: actorUserId,
        }),
      );

      const entryLines: CreateJournalEntryLineDto[] = [];
      let cashOutBase = 0;
      /** What each supplier's payable is relieved by: one line each, so the ledger says whom was paid. */
      const relievedBySupplier = new Map<string, number>();
      let withheldBase = 0;
      let discountBase = 0;
      let exchangeDifferenceBase = 0;

      for (const line of dto.lines) {
        const bill = billsById.get(line.vendorBillId);
        if (!bill) {
          throw new BadRequestError('accounts_payable.bill_id_does_not_exist_organization', {
            id: line.vendorBillId,
          });
        }
        if (
          bill.status !== VendorBillStatus.OPEN &&
          bill.status !== VendorBillStatus.PARTIALLY_PAID
        ) {
          throw new BadRequestError('accounts_payable.bill_id_status_cannot_take_payment', {
            id: bill.id,
            status: bill.status,
          });
        }

        const withheld = roundAmount(
          (line.taxWithheld ?? 0) + (line.incomeTaxWithheld ?? 0),
        );
        const discount = roundAmount(line.discount ?? 0);
        const settled = roundAmount(line.amount + withheld + discount);

        if (toCents(settled) > toCents(bill.balance)) {
          throw new BadRequestError('accounts_payable.settlement_settled_exceeds_balance_balance_bill', {
            id: bill.id,
            balance: bill.balance,
            settled,
          });
        }

        // Two rates: the one the bill was booked at, and today's. Their difference on the amount
        // settled is a realised gain or loss, and it has to be booked or the payables ledger will
        // not clear.
        const paymentRate = await this.exchangeRates.rateFor(
          bill.currencyCode,
          baseCurrency,
          dto.paymentDate,
          manager,
        );
        const bookedRate = Number(bill.exchangeRate) || 1;

        // The funds leave a real account with a currency of its own. Paying a USD bill out of a
        // EUR account is a conversion at a rate the caller has not stated, and inventing one
        // would misstate cash; paying it out of a base-currency account is measurable at the
        // day's rate, and out of a USD account it is no conversion at all.
        if (
          bankAccount.currencyCode !== bill.currencyCode &&
          bankAccount.currencyCode !== baseCurrency
        ) {
          throw new BadRequestError('accounts_payable.bill_bill_cannot_paid_from_account', {
            bill: bill.currencyCode,
            account: bankAccount.currencyCode,
          });
        }

        const cashBase = convert(line.amount, paymentRate);
        const relievedAtBookedRate = convert(settled, bookedRate);
        const withheldAtPaymentRate = convert(withheld, paymentRate);
        const discountAtPaymentRate = convert(discount, paymentRate);
        const difference = roundAmount(
          relievedAtBookedRate -
            (cashBase + withheldAtPaymentRate + discountAtPaymentRate),
        );

        cashOutBase = roundAmount(cashOutBase + cashBase);
        relievedBySupplier.set(bill.vendorId, roundAmount((relievedBySupplier.get(bill.vendorId) ?? 0) + relievedAtBookedRate));
        withheldBase = roundAmount(withheldBase + withheldAtPaymentRate);
        discountBase = roundAmount(discountBase + discountAtPaymentRate);
        exchangeDifferenceBase = roundAmount(exchangeDifferenceBase + difference);

        bill.balance = roundAmount(bill.balance - settled);
        bill.status =
          toCents(bill.balance) === 0
            ? VendorBillStatus.PAID
            : VendorBillStatus.PARTIALLY_PAID;
        if (bill.status === VendorBillStatus.PAID) {
          bill.paidAt = toIsoDate(dto.paymentDate);
        }
        await manager.save(bill);

        await manager.save(
          manager.create(VendorPayment, {
            paymentBatchId: batch.id,
            vendorBillId: bill.id,
            date: toIsoDate(dto.paymentDate) as unknown as Date,
            amount: settled,
            // What left the bank, in the bank account's currency: the bill's own amount when they
            // share a currency, its value at the day's rate when the account is in the base one.
            amountPaid: bankAccount.currencyCode === bill.currencyCode ? line.amount : cashBase,
            taxWithheld: line.taxWithheld ?? 0,
            incomeTaxWithheld: line.incomeTaxWithheld ?? 0,
            discount,
            exchangeDifference: difference,
            exchangeRate: paymentRate,
          }),
        );
      }

      const push = (accountId: string, debitAmount: number, creditAmount: number, description: LedgerText | string, supplierId?: string) => {
        if (toCents(debitAmount) === 0 && toCents(creditAmount) === 0) return;
        entryLines.push({
          accountId,
          debit: debitAmount,
          credit: creditAmount,
          supplierId,
          ...described(description),
          valuations: [
            { ledgerId: ledger.id, debit: debitAmount, credit: creditAmount },
          ],
        });
      };

      const paid = await this.narrative.describeAll(manager, organizationId, {
        payable: { key: 'ledger.vendor_payment.payable_settled' },
        bankOut: { key: 'ledger.vendor_payment.bank_out' },
        withheld: { key: 'ledger.vendor_payment.withheld_from_supplier' },
        discount: { key: 'ledger.vendor_payment.early_payment_discount' },
        forex: { key: 'ledger.vendor_payment.exchange_difference' },
        entry: {
          key: 'ledger.vendor_payment.batch',
          params: { batch: batch.number },
        },
      });

      for (const [supplierId, amount] of relievedBySupplier) {
        push(settings.defaultAccountsPayableId, amount, 0, paid.payable, supplierId);
      }
      push(bankAccount.glAccountId, 0, cashOutBase, paid.bankOut);

      if (toCents(withheldBase) !== 0) {
        const withholdingPayableId = await this.resolveAccount(
          manager,
          organizationId,
          AccountRole.WITHHOLDING_PAYABLE,
          settings.defaultTaxWithheldPayableId,
        );
        if (!withholdingPayableId) {
          throw new BadRequestError('accounts_payable.no_withholding_payable_account_configured_document');
        }
        push(withholdingPayableId, 0, withheldBase, paid.withheld);
      }

      if (toCents(discountBase) !== 0) {
        const discountAccountId = await this.resolveAccount(
          manager,
          organizationId,
          AccountRole.SALES_DISCOUNTS,
          settings.defaultSalesDiscountsId,
        );
        if (!discountAccountId) {
          throw new BadRequestError('accounts_payable.no_discount_account_configured_so_early');
        }
        push(discountAccountId, 0, discountBase, paid.discount);
      }

      if (toCents(exchangeDifferenceBase) !== 0) {
        const forexAccountId = await this.resolveAccount(
          manager,
          organizationId,
          AccountRole.FOREX_GAIN_LOSS,
          settings.defaultForexGainLossAccountId,
        );
        if (!forexAccountId) {
          throw new BadRequestError('accounts_payable.no_exchange_difference_account_configured_payment');
        }
        push(
          forexAccountId,
          exchangeDifferenceBase < 0 ? Math.abs(exchangeDifferenceBase) : 0,
          exchangeDifferenceBase > 0 ? exchangeDifferenceBase : 0,
          paid.forex,
        );
      }

      const entry = await this.journalEntriesService.createWithManager(
        manager,
        {
          date: toIsoDate(dto.paymentDate),
          ...described(paid.entry),
          journalId: paymentJournal.id,
          lines: entryLines,
        } as CreateJournalEntryDto,
        organizationId,
        { actorUserId, module: ModuleSlug.AP, systemReason: 'vendor-payment', source: { type: 'VENDOR_PAYMENT', id: batch.id } },
      );

      batch.status = PaymentBatchStatus.PAID;
      batch.journalEntryId = entry.id;
      const finalBatch = await manager.save(batch);

      this.logger.log(
        `Lote de pago ${finalBatch.id} contabilizado en ${entry.entryNumber}: ${dto.lines.length} facturas.`,
      );
      return finalBatch;
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Reads
  // ───────────────────────────────────────────────────────────────────────────

  async findAll(
    organizationId: string,
    options: { branchId?: string; actorUserId?: string } = {},
  ): Promise<ListedVendorBill[]> {
    const query = this.vendorBillRepository
      .createQueryBuilder('bill')
      .leftJoinAndSelect('bill.vendor', 'vendor')
      .where('bill.organizationId = :organizationId', { organizationId });
    if (options.actorUserId || options.branchId) {
      const scope = await loadBranchScope(this.dataSource.manager, organizationId, options.actorUserId ?? null);
      applyBranchScope(query, 'bill', scope, options.branchId);
    }
    const bills = await query.orderBy('bill.date', 'DESC').getMany();
    const standings = await this.selfIssued.standings(organizationId, bills);
    return bills.map((bill) => Object.assign(bill, { selfIssuedStanding: standings.get(bill.id) ?? null }));
  }

  /**
   * The document the company issued itself for the bill, as its authority sees it, or the one that
   * replaces what it issued on paper during a contingency (`replaces`); null where there is neither.
   */
  async selfIssuedDocument(id: string, organizationId: string): Promise<SelfIssuedDocument | null> {
    const bill = await this.findOne(id, organizationId);
    return this.selfIssued.document(bill.id, organizationId);
  }

  /** Send again, corrected, the document of a bill its authority rejected or never received. */
  async reissueSelfIssuedDocument(id: string, organizationId: string, reason: string, actorUserId: string): Promise<SelfIssuedDocument | null> {
    return this.selfIssued.reissue(id, organizationId, reason, actorUserId);
  }

  async findOne(id: string, organizationId: string, actorUserId?: string): Promise<VendorBill> {
    const bill = await this.vendorBillRepository.findOne({
      where: { id, organizationId },
      relations: ['lines', 'vendor'],
    });
    if (!bill) {
      throw new NotFoundError('accounts_payable.vendor_bill_id_not_found', { id });
    }
    if (actorUserId) {
      assertDocumentInScope(await loadBranchScope(this.dataSource.manager, organizationId, actorUserId), bill.branchId);
    }
    return bill;
  }

  async listPayments(id: string, organizationId: string): Promise<VendorPayment[]> {
    await this.findOne(id, organizationId);
    // With the payment each one belongs to, so a voided payment reads as voided rather than as
    // money that settled the bill.
    return this.dataSource.getRepository(VendorPayment).find({
      where: { vendorBillId: id },
      relations: ['paymentBatch'],
      order: { date: 'ASC' },
    });
  }

  /** The branches an ageing report covers: one asked for, the reader's own, or all (`{}`). */
  private async agingBranchFilter(
    organizationId: string,
    options: { branchId?: string; actorUserId?: string },
  ): Promise<{ branchId?: string | FindOperator<string> }> {
    if (!options.actorUserId && !options.branchId) return {};
    const scope = await loadBranchScope(this.dataSource.manager, organizationId, options.actorUserId ?? null);
    if (options.branchId) {
      assertDocumentInScope(scope, options.branchId);
      return { branchId: options.branchId };
    }
    return scope.allowed ? { branchId: In(scope.allowed) } : {};
  }

  /**
   * What is owed, by supplier and by how overdue it is.
   *
   * There was no ageing report of any kind — for payables or receivables — which is the report a
   * treasurer opens to decide what to pay and an auditor asks for to substantiate the balance.
   */
  async aging(
    organizationId: string,
    asOf: Date | string = new Date(),
    options: { branchId?: string; actorUserId?: string } = {},
  ): Promise<AgingReport> {
    const asOfDate = toIsoDate(asOf);
    // A slice by branch is a view of the same report; the whole-company figure is still the one
    // that ties to the control account. A person limited to some branches only ever sees theirs.
    const branchFilter = await this.agingBranchFilter(organizationId, options);
    const settings = await this.orgSettings.requireForOrg(organizationId);
    const baseCurrency = settings.baseCurrency;

    const bills = await this.vendorBillRepository.find({
      where: {
        organizationId,
        status: In([VendorBillStatus.OPEN, VendorBillStatus.PARTIALLY_PAID]),
        ...branchFilter,
      },
      relations: ['vendor'],
    });

    // An entry of the ledger belongs to no branch: it is in the whole company's ageing, and only there.
    const wholeCompany = Object.keys(branchFilter).length === 0;
    const entries = wholeCompany ? await openPartyEntries(this.dataSource.manager, organizationId, 'supplier', asOfDate) : [];

    // The rate AS OF the reporting date, not the one each document was booked at.
    //
    // The control account in the general ledger is restated to the closing rate by the period-end
    // revaluation. Ageing at the booked rate therefore drifted from it a little further after every
    // close, and nothing reported the gap — so the one control an auditor applies to a subledger,
    // tying it to its control account, silently stopped working.
    const currencies = [
      ...new Set(
        [...bills, ...entries]
          .map((bill) => (bill.currencyCode ?? baseCurrency).toUpperCase())
          .filter((code) => code !== baseCurrency),
      ),
    ];
    const closingRates = new Map<string, number>();
    let unconvertedDocuments = 0;
    for (const currency of currencies) {
      try {
        closingRates.set(
          currency,
          await this.exchangeRates.rateFor(currency, baseCurrency, asOfDate),
        );
      } catch {
        // No quote on file for that day. The document stays at its booked rate and is counted, so
        // the report can say how much of it is not at the closing rate rather than pretending.
        this.logger.warn(
          `Sin tasa ${currency}→${baseCurrency} al ${asOfDate}; ` +
            'esos documentos se antigüedad a la tasa de registro.',
        );
      }
    }

    const byVendor = new Map<string, AgingRow>();

    for (const bill of bills) {
      if (toCents(bill.balance) === 0) continue;
      const daysOverdue = daysPastDue(toIsoDate(bill.dueDate), asOfDate);

      const currency = (bill.currencyCode ?? baseCurrency).toUpperCase();
      const closingRate = currency === baseCurrency ? 1 : closingRates.get(currency);
      if (currency !== baseCurrency && closingRate === undefined) unconvertedDocuments += 1;
      const amount = convert(bill.balance, closingRate ?? (Number(bill.exchangeRate) || 1));

      const row = byVendor.get(bill.vendorId) ?? emptyAgingRow(bill.vendorId, bill.vendor?.name ?? bill.vendorId);
      addToAgingRow(row, daysOverdue, amount);
      byVendor.set(bill.vendorId, row);
    }

    addEntriesToAging(byVendor, entries, asOfDate, (amount, currency) => {
      const rate = currency === baseCurrency ? 1 : closingRates.get(currency);
      return rate === undefined ? null : convert(amount, rate);
    });

    const { rows, totals } = agingRowsAndTotals(byVendor.values());

    // The general ledger's own figure for the same thing, so the two can be compared on the page.
    const controlAccountBalance = await this.payablesControlBalance(
      organizationId,
      settings,
      asOfDate,
    );

    return {
      asOfDate,
      currencyCode: baseCurrency,
      controlAccountBalance,
      // Signed: positive means the subledger claims more is owed than the ledger records.
      controlAccountDifference: roundAmount(totals.total - controlAccountBalance),
      coversWholeCompany: wholeCompany,
      unconvertedDocuments,
      rows,
      totals,
    };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Voiding
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Annul a bill: reverse it in the ledger, take the goods back out of stock, and say who and why.
   *
   * ## What this used to do
   *
   * It marked the document VOID, set its balance to zero, **increased** inventory for every product
   * line, and emitted `vendor.bill.voided` — an event with no listener anywhere in the repository.
   * Two independent corruptions followed from that.
   *
   * The journal entry stayed. The payable and the expense remained in the general ledger for good
   * while the subledger reported the bill annulled: a permanent divergence between the two, with no
   * report that would ever surface it. The receipts side has always done this correctly
   * (`CustomerPaymentsService.voidPayment` reverses), so the asymmetry was the whole of the bug.
   *
   * And the stock movement ran the wrong way. Approving a purchase never increased stock, so
   * annulling one *added* goods that had never arrived — the longer a tenant used the void, the
   * more phantom inventory it accumulated. Approval now receives the goods and this returns them,
   * which is the only pairing that nets to zero.
   */
  async voidBill(
    id: string,
    organizationId: string,
    dto: { reason: string; reversalDate?: string },
    actorUserId: string,
  ): Promise<VendorBill> {
    const { reason } = dto;
    return this.dataSource.transaction(async (manager) => {
      // Locked first: a payment or a debit note being recorded against this bill right now must
      // either finish before the void reads the bill, or see it voided.
      await manager.query(
        `SELECT "id" FROM "vendor_bills" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`,
        [id, organizationId],
      );
      const bill = await manager.findOne(VendorBill, {
        where: { id, organizationId },
        relations: ['lines', 'vendor'],
      });
      if (!bill) {
        throw new NotFoundError('accounts_payable.invoice_void_id_not_found', { id });
      }
      if (bill.status === VendorBillStatus.VOID) {
        throw new BadRequestError('accounts_payable.invoice_has_already_voided');
      }

      // Same rule as payments: a standing debit note reduces THIS bill, and voiding the bill under
      // it left the note alive and un-voidable (its bill was gone) while the payables control
      // account drifted from the aging by the note's amount (audit 2026-10-31, AP-01). The notes
      // are voided first, each with its own reversal; then the bill.
      const [{ notes }] = await manager.query(
        `SELECT COUNT(*)::int AS notes FROM "vendor_debit_note"
          WHERE "vendor_bill_id" = $1 AND "organization_id" = $2 AND "status" <> 'VOIDED'`,
        [id, organizationId],
      );
      if (notes > 0) {
        throw new BadRequestError('accounts_payable.bill_with_debit_notes_cannot_voided', { count: notes });
      }

      // A bill with payments against it cannot be annulled: the payments would be left pointing at
      // a document that no longer owes anything. It used to set `balance = 0` on a partially paid
      // bill and leave the payments orphaned.
      // Only payments still standing: a voided payment gave back everything it settled.
      const payments = await manager
        .createQueryBuilder(VendorPayment, 'payment')
        .innerJoin('payment.paymentBatch', 'batch')
        .where('payment.vendorBillId = :id', { id })
        .andWhere('batch.organizationId = :organizationId', { organizationId })
        .andWhere('batch.status <> :void', { void: PaymentBatchStatus.VOID })
        .getCount();
      if (payments > 0) {
        throw new BadRequestError('accounts_payable.bill_with_payments_applied_cannot_voided');
      }

      // A bill fixed assets were capitalized from (audit 2026-11-07, FINB-15): voiding it would take
      // their cost out of the ledger while the register kept them — or, for one already sold, take
      // it out twice. The assets are deleted, or linked to what really brought them in, first.
      // An asset capitalized from it, or a later cost added to one from it (FINB-16).
      const capitalized: Array<{ number: string }> = await manager.query(
        `SELECT DISTINCT fa."number" FROM "fixed_asset" fa
          WHERE fa."organization_id" = $2
            AND ((fa."vendor_bill_id" = $1 AND fa."capitalization_method" = 'VENDOR_BILL')
              OR EXISTS (SELECT 1 FROM "fixed_asset_events" e
                          WHERE e."fixed_asset_id" = fa."id" AND e."organization_id" = $2 AND e."type" = 'ADDITION'
                            AND e."voided_at" IS NULL AND e."vendor_bill_id" = $1))
          ORDER BY fa."number"`,
        [id, organizationId],
      );
      if (capitalized.length > 0) {
        throw new ConflictError('accounts_payable.bill_capitalized_as_fixed_assets', {
          assets: capitalized.map((asset) => asset.number).join(', '),
        });
      }

      await this.holdGoodsOf(bill, manager);
      // A document of the company's own that its authority holds, or may hold, is not undone by
      // voiding the bill; one it rejected or never received is withdrawn with it (QA-01).
      await this.selfIssued.withdrawForVoid(manager, bill, actorUserId, reason);

      // Only a bill that reached the ledger has anything to reverse or to return. A draft or a
      // rejected bill never posted and never received goods.
      const wasPosted =
        bill.status === VendorBillStatus.OPEN ||
        bill.status === VendorBillStatus.PARTIALLY_PAID;

      // What the bill itself received goes back out, in this transaction and at the cost it came
      // in at, from the warehouse it entered (AP-05). The part matched against a purchase-order
      // receipt stays in stock: the goods did arrive, and the reversal below puts them back into
      // "received not invoiced", which is exactly their state once the bill is gone. Goods the
      // warehouse no longer holds — sold since — cannot be un-received: the stock ledger refuses,
      // and the void with it, instead of reversing an entry the kardex cannot follow.
      const rate = Number(bill.exchangeRate) > 0 ? Number(bill.exchangeRate) : 1;
      const voidLines = wasPosted
        ? bill.lines
            .map((line) => ({
              productId: line.productId,
              quantity: roundQuantity(line.quantity - (line.grniQuantity ?? 0)),
              unitCost: roundAmount(Number(line.unitPrice) * rate),
              stockFactor: Number(line.stockFactor) || 1,
            }))
            .filter((line) => line.productId && line.quantity > 0)
        : [];
      if (wasPosted) {
        await this.releaseBilledQuantities(manager, bill);
        if (voidLines.length) {
          await this.goodsReceipt.returnGoods(
            manager,
            organizationId,
            {
              reference: vendorBillName(bill),
              sourceType: 'vendor_bill_void',
              sourceId: bill.id,
              date: toIsoDate(dto.reversalDate ?? new Date()),
              reason,
              warehouseId: bill.receiptWarehouseId ?? null,
              place: { branchId: bill.branchId ?? null },
              // The reversal of the bill's entry gives the value back; nothing to post here.
              posted: false,
              // The lots the bill brought in go back out (V4).
              reverseOf: { sourceType: 'vendor_bill', sourceId: bill.id },
              lines: voidLines.map((line) => ({
                productId: line.productId as string,
                quantity: line.quantity,
                unitCost: line.unitCost,
                stockFactor: line.stockFactor,
              })),
            },
            actorUserId,
          );
        }
        // A price difference the stock absorbed comes back out of it. If those goods have been
        // sold since, there is no stock left to carry it back and the reversal would leave the
        // inventory account and the kardex apart: the bill is corrected with a debit note instead.
        const absorbedBy = bill.lines.filter((line) => line.productId && toCents(Number(line.receivedCostAbsorbed ?? 0)) !== 0);
        const back = await this.goodsReceipt.absorbReceivedCostDifferences(
          manager,
          organizationId,
          absorbedBy.map((line) => ({
            productId: line.productId as string,
            quantity: Number(line.receivedCostUnits ?? 0),
            amount: -Number(line.receivedCostAbsorbed),
            stockFactor: Number(line.stockFactor) || 1,
          })),
        );
        const consumed = absorbedBy.find((line, i) => toCents(back[i].absorbed) !== toCents(-Number(line.receivedCostAbsorbed)));
        if (consumed) {
          throw new BadRequestError('accounts_payable.bill_price_difference_already_consumed', { product: consumed.product });
        }
      }

      if (bill.journalEntryId) {
        const reversal = await this.journalEntriesService.createSystemReversal(
          bill.journalEntryId,
          organizationId,
          {
            reversalDate: toIsoDate(dto.reversalDate ?? new Date()),
            reason: { key: 'ledger.reversal.vendor_bill_voided', params: { reason } },
          },
          manager,
          { actorUserId, module: ModuleSlug.AP, systemReason: 'vendor-bill-void' },
        );
        bill.reversalJournalEntryId = reversal.id;
      }

      bill.status = VendorBillStatus.VOID;
      bill.balance = 0;
      bill.voidReason = reason;
      bill.voidedAt = new Date();
      bill.voidedByUserId = actorUserId;
      const voided = await manager.save(bill);

      const voidedPayload: VendorBillVoidedEvent = {
        billId: bill.id,
        organizationId,
        reason,
        actorUserId,
        reversalJournalEntryId: bill.reversalJournalEntryId,
        branchId: bill.branchId,
        lines: voidLines,
        wasPosted,
      };
      await this.afterCommit.runAfterCommit(
        manager,
        `vendor-bill-voided:${bill.id}`,
        () => Promise.resolve(this.eventEmitter.emit(BUSINESS_EVENTS.VENDOR_BILL_VOIDED, voidedPayload)),
      );
      this.logger.log(
        `Factura ${id} anulada por ${actorUserId}. Razón: ${reason}. Reversión: ${bill.reversalJournalEntryId ?? 'sin asiento previo'}.`,
      );
      return voided;
    });
  }

  async remove(): Promise<void> {
    throw new ForbiddenError('accounts_payable.deleting_invoices_not_allowed_use_void');
  }
}

/**
 * A bill can be raised only against an order the company actually committed to (AP-05): approved,
 * sent, or being received. A draft or an order still awaiting approval is not a purchase yet, and
 * a cancelled one is no longer one — billing against either put goods into stock nobody ordered.
 */
const BILLABLE_ORDER_STATUSES: ReadonlySet<string> = new Set([
  PurchaseOrderStatus.APPROVED,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIALLY_RECEIVED,
  PurchaseOrderStatus.RECEIVED,
  // Closed short: what was received is still owed to the supplier and billed (CMP-15).
  PurchaseOrderStatus.CLOSED,
]);

function assertOrderBillable(order: { number?: string | null; status?: string | null } | null | undefined): void {
  if (order && !BILLABLE_ORDER_STATUSES.has(String(order.status))) {
    throw new BadRequestError('accounts_payable.purchase_order_not_billable', {
      order: order.number ?? '',
      status: String(order.status ?? ''),
    });
  }
}

/** A line as it is recorded: what was entered, with the figures computed for it. */
type RecordedLine = {
  product: string;
  quantity: number;
  unitPrice: number;
  productId?: string;
  expenseAccountId?: string;
  purchaseOrderLineId?: string | null;
  unitOfMeasure?: string | null;
  nature?: VendorBillLineNature | null;
  taxRate?: number | null;
  lots?: DocumentLot[] | null;
};

/** A bill's lines as somebody stated them, with the supplier's usual expense account and their lots in order. */
function statedLines(lines: CreateVendorBillDto['lines'], usualExpenseAccountId?: string | null) {
  return lines.map((line) => ({
    ...line,
    expenseAccountId: line.expenseAccountId ?? (line.productId ? undefined : usualExpenseAccountId ?? undefined),
    lots: normaliseDocumentLots(line.lots),
  }));
}

/** The computed figures, under the names the bill stores them by. */
function recordedFigures<Line extends BillFigureLine>(figures: BillFigures<Line>) {
  return {
    lines: figures.lines,
    total: figures.total,
    goodsAmount: figures.goodsAmount,
    servicesAmount: figures.servicesAmount,
    taxAmount: figures.taxAmount,
    taxToCost: figures.taxToCost,
    taxProportional: figures.taxProportional,
    exciseAmount: figures.exciseAmount,
    otherTaxes: figures.otherTaxes,
    serviceCharge: figures.serviceCharge,
    taxWithheld: figures.taxWithheld,
    incomeTaxWithheld: figures.incomeTaxWithheld,
    withholdingRegimeCodes: figures.regimeCodes,
    withholdingOverrideReason: figures.withholdingOverrideReason,
    fiscalAttributes: figures.fiscalAttributes,
  };
}
