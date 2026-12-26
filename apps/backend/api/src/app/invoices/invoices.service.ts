import type {
  LedgerEffect,
  LedgerEffectLine,
  LocalizedName,
  Precondition,
  TransitionEffect,
  TransitionPreview,
} from '@virtex/shared/types';
import { DocumentLot, normaliseDocumentLots } from '../inventory/contracts/stock-lots.contract';
import { Injectable, Logger } from '@nestjs/common';
import { likeTerm } from '../common/database/search-term';
import { BUSINESS_EVENTS } from '../contracts/business-events/business-events.contract';
import { standardSalesTaxRate } from '../inventory/contracts/sellable-product.contract';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager, In, IsNull } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  Invoice,
  InvoiceStatus,
  InvoiceType,
  CancellationMode,
  PaymentMethod,
} from './entities/invoice.entity';
import { InvoiceLineItem, LineExciseDetails, TaxTreatment } from './entities/invoice-line-item.entity';
import { CreateInvoiceDto, InvoiceLineDto, UpdateInvoiceDraftDto } from './dto/create-invoice.dto';
import { CreateCreditNoteDto } from './dto/create-credit-note.dto';
import { CancelInvoiceBodyDto, DebitNoteBodyDto } from './dto/debit-note.dto';
import {
  adjustmentCodeFor,
  cancellationRouteFor,
  fiscalAuthorityOf,
  fiscalDocumentTypesFor,
  fiscalIdentifierLabel,
  creditNoteRefundsTax,
  gratuitousTransferOf,
  isElectronicDocumentType,
  knownMarket,
  marketExcise,
  marketFor,
  type MarketGratuitousTransfer,
  type CancellationRoute,
  type MarketExcise,
  validateDocumentFiscalAttributes,
  documentFiscalFieldsFor,
  resolveDocumentFiscalAttributes,
  type FiscalFieldSpec,
} from '../markets';
import {
  assertGratuitousDocumentType,
  assertGratuitousRequest,
  assertGratuitousValueFloor,
  gratuitousTermsFor,
  NO_WITHHOLDING,
} from './gratuitous-transfer';
import { fiscalReasonsOn, type FiscalReason } from '../localization/contracts/fiscal-reasons.contract';
import { CustomersService } from '../customers/customers.service';
import { StockReservationRegistry } from '../contracts/stock-reservations/stock-reservation.contract';
import { ResolvedUnit, UnitConversionPort, perLineUnit, toStockQuantity } from '../inventory/contracts/unit-conversion.contract';
import { GoodsOfSaleService } from '../sales/services/goods-of-sale.service';
import { Product, ProductKind } from '../inventory/entities/product.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { OrgSettingsService } from '../organizations/services/org-settings.service';
import { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import { FiscalAdapterFactory } from './adapters/fiscal-adapter.factory';
import { noteEmissionOf } from './adapters/note-emission';
import { DocumentSequencesService } from '../shared/document-sequences/document-sequences.service';
import { DocumentType } from '../shared/document-sequences/entities/document-sequence.entity';
import { SaasService } from '../saas/saas.service';
import { SaasResource } from '../saas/enums/saas-resource.enum';
import { SigningReadinessService } from '../einvoicing/services/signing-readiness.service';
import { InvoicePostingService } from './services/invoice-posting.service';
import { publishInvoiceEvent } from './public-api/invoice-events';
import { PriceResolver, type ResolvedPrice } from '../price-lists/price-resolver.service';
import { FiscalSubmissionService } from '../einvoicing/services/fiscal-submission.service';
import { FiscalContingencyService } from '../einvoicing/services/fiscal-contingency.service';
import { ComputedDocument, ComputedLine, computeDocument, ExciseComponentInput, TaxableLineInput } from './sales-tax.engine';
import { statutoryTaxRatesOn } from '../localization/contracts/statutory-tax-rates.contract';
import { convertToCurrency, roundAmount, roundToCurrency, toMinorUnits } from '../common/money';
import { WithholdingResolverService } from './services/withholding-resolver.service';
import { TenantBookkeepingProvisioner } from '../accounting/provisioning/tenant-bookkeeping.provisioner';
import { FiscalSubmission } from '../einvoicing/entities/fiscal-submission.entity';
import { UnreceivedCause, unreceivedCauseOf, unreceivedCauseSql } from '../einvoicing/services/fiscal-rejection.service';
import { InvoiceRenderContext, PrintedReference } from './services/invoice-renderer.service';
import { EmissionKind, FiscalDocumentTypeOption, FiscalNumberAssignment } from './interfaces/fiscal-adapter.interface';
import { certificatePolicyFor } from '../einvoicing/contracts/certificate-policy';
import type { FiscalEmissionMode } from '../organizations/contracts/fiscal-emission-mode.contract';

/** One type the invoice form may offer, with what stands in its way (see `issuableTypes`). */
/** How each line of a previewed document was priced, in the order of its lines. */
export interface LinePricing {
  unitPrice: number;
  priceListId: string | null;
  listPrice: number | null;
  /** The unit the line is in, and the stock units one of it holds (INV-14). */
  unitOfMeasure: string;
  stockFactor: number;
}

/** A preview: the computed figures, and the price each line will carry. */
export type PreviewedDocument = ComputedDocument & { pricing: LinePricing[] };

export interface IssuableTypeOption extends FiscalDocumentTypeOption {
  /** Always stated here: from the adapter, or from the market's catalogue. */
  electronic: boolean;
  /** The company holds a live range for it. */
  available: boolean;
  /** Available, and nothing else is missing: it can be issued now. */
  issuable: boolean;
  /** Catalogue key naming what is missing, or null. */
  blockedBy: string | null;
}

export interface IssuableTypes {
  mode: FiscalEmissionMode;
  options: IssuableTypeOption[];
  certificateReady: boolean;
  /**
   * The kind an invoice with no type chosen is issued as, in a market that has both kinds; null
   * where there is no choice to make.
   */
  automaticKind: EmissionKind | null;
  /** The market has traditional and electronic types: the emission mode means something there. */
  bothKinds: boolean;
  /** The market's electronic documents are signed with a certificate the company uploads. */
  certificateRequired: boolean;
}
import { fiscalDate, organizationTimeZone } from '../shared/fiscal-clock';
import { BadRequestError, ConflictError, NotFoundError } from '../i18n/localized.exception';
import { Tax, TaxType } from '../taxes/entities/tax.entity';
import { TaxDeterminationService } from '../localization/fiscal/tax-determination/tax-determination.service';
import {
  TaxDetermination,
  TaxDeterminationAddress,
} from '../localization/fiscal/tax-determination/tax-determination.types';
import { Customer } from '../customers/entities/customer.entity';
import { buyerSnapshotFrom, buyerSnapshotOf } from './buyer-snapshot';
import { toIsoDate } from '../common/dates';
import { remedyFor } from '../shared/remedies/remedies';
import { issuedDocumentFiscalAttributes } from '../organizations/contracts/fiscal-identity.contract';
import { runAsTenantJob } from '../shared/tenancy/tenant-job';
import { I18nService } from '../i18n/i18n.service';
import { currentLanguage } from '../i18n/request-locale';
import { localizedFiscalField } from '../localization/contracts/localized-fiscal-field.contract';
import { isLocalizedError } from '../i18n/localized.exception';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { JournalEntry } from '../journal-entries/entities/journal-entry.entity';
import { applyBranchScope, assertDocumentInScope, loadBranchScope, reassignDocumentBranch, resolveDocumentBranch } from '../organizations/contracts/branch.contract';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';

/**
 * Whether the authority holds a valid document for an invoice, as the list filters on it (QA-20).
 *
 * `NONE`: the authority rejected it, or never received it (`unreceivedCauseSql`), and it is still a
 * live document — not a draft, which has no number, nor annulled, which already left every book
 * the authority reads. `VALID`: every other one. The register shows the first as «Sin validez
 * fiscal» rather than by its stored status, so a filter on a stored status (Por cobrar, Pagada)
 * asks for `VALID` too and the rows it returns read what was asked for.
 */
export enum InvoiceFiscalValidity {
  NONE = 'none',
  VALID = 'valid',
}

/** The stored statuses under which an invoice the authority holds nothing valid for still stands so. */
export const STATUSES_WITHOUT_STANDING: readonly InvoiceStatus[] = [InvoiceStatus.DRAFT, InvoiceStatus.VOID];

/** An invoice as the register lists it: with where it stands with its authority. */
export type ListedInvoice = Invoice & {
  /**
   * Why the authority holds no valid document for it — it rejected it, or never received it — or
   * null where it may hold one, or where the invoice was never sent to one.
   */
  fiscalCause: UnreceivedCause | null;
};

export interface InvoiceListQuery {
  page?: number;
  limit?: number;
  status?: InvoiceStatus;
  /** Only the invoices the authority holds no valid document for, or only the others (QA-20). */
  fiscalValidity?: InvoiceFiscalValidity;
  customerId?: string;
  /** Leave drafts out: what a customer sees of their own documents (CS-01). */
  excludeDrafts?: boolean;
  /** One branch. Refused if it is outside the caller's branches. */
  branchId?: string;
  /** Who is asking; when given, the list never shows documents outside their branches. */
  actorUserId?: string;
  from?: string;
  to?: string;
  search?: string;
  /** A column of the list (`INVOICE_LIST_SORT`); anything else keeps the default order. */
  sort?: string;
  direction?: string;
}

/**
 * The columns the invoice list can be ordered by (QA B-01). A whitelist, because the value comes
 * from the query string and becomes SQL: an unknown column is ignored, never interpolated.
 */
export const INVOICE_LIST_SORT: Readonly<Record<string, string>> = {
  number: 'invoice.invoiceNumber',
  fiscalNumber: 'invoice.fiscalNumber',
  customer: 'invoice.customerName',
  issueDate: 'invoice.issueDate',
  dueDate: 'invoice.dueDate',
  total: 'invoice.total',
  status: 'invoice.status',
};

/** What the invoicing screen needs to present a correct form for this tenant's market. */
export interface InvoicingContext {
  ready: boolean;
  missing: string[];
  countryCode: string | null;
  baseCurrency: string | null;
  taxRates: number[];
  /**
   * The fixed taxes of the tenant's catalogue in force today (FAC-TX-01), with their amount per
   * unit in the books' currency: what a product can carry beside its rate.
   */
  fixedTaxes: Array<{ id: string; name: string; nameTranslations: LocalizedName; amount: number }>;
  /**
   * Whether the market's regime issues sales debit notes through the product (FAC-INV-05): the
   * screen offers one only where the server would issue it.
   */
  debitNotes: boolean;
  /**
   * Whether the market offers a delivery free of charge (F-07), on which of the company's types,
   * and whether its chart has the account it is charged to: the form offers one only where the
   * server would issue it.
   */
  gratuitousTransfer: { documentTypes: string[]; accountConfigured: boolean } | null;
  taxRequiresConfiguration: boolean;
  /**
   * How the market's tax is set (`markets/<cc>/taxes.ts`). `BY_JURISDICTION` (the United States) means
   * the rate is determined from the buyer's address and the jurisdictions the company registered —
   * the form shows the rate the server determined instead of asking for one.
   */
  taxModel: 'NATIONAL_RATES' | 'BY_JURISDICTION';
  /**
   * The jurisdictions the company collects in, in a `BY_JURISDICTION` market: state and combined
   * rate, so the form can say «sales tax by destination — 2 states registered» or send the person
   * to register the first one.
   */
  registeredJurisdictions: Array<{ stateCode: string; rate: number }>;
  /**
   * In a `BY_JURISDICTION` market, what happens with no jurisdiction registered: the United States
   * invoices without tax (no nexus, no tax), every other market refuses to issue until its tax is
   * configured (LOC-01). The form used to tell a Brazilian company, in the United States' words,
   * that its invoice «will be issued without tax» — which the server then refused (audit
   * 2026-11-07, LOC-03).
   */
  untaxedWithoutRegistration: boolean;
  /** The types the company may offer on an invoice, each with what stands in its way. */
  fiscalDocumentTypes: IssuableTypeOption[];
  /**
   * What the market's authority asks of each document (`FiscalFieldSpec.documentLevel`), in the
   * reader's language, each with the company's own answer — the one a document declares when it
   * states none (audit 2026-12-13, F-06). Empty where the market asks nothing of a document.
   */
  documentFiscalFields: Array<FiscalFieldSpec & { companyAnswer: string | null }>;
  /** Traditional, electronic, or both (`OrganizationSettings.fiscalEmissionMode`). */
  emissionMode: FiscalEmissionMode;
  /** The kind an invoice with no type chosen is issued as, or null where there is no choice. */
  automaticKind: EmissionKind | null;
  /** The market has both kinds of document, so the emission mode applies to it. */
  emissionModeApplies: boolean;
  /** The company takes the dispensations its authority grants from a filing (`OrganizationSettings.returnDispensations`, R-19). */
  appliesReturnDispensations: boolean;
  /** The market's electronic documents need a signing certificate the company uploads. */
  certificateRequired: boolean;
  /** The market's tax authority, as it calls itself (`DGII`, `SAT`, `DIAN`), or null. */
  fiscalAuthority: string | null;
  /** The name of the company's fiscal identifier in its market (`RNC`, `RFC`, `NIT`…). */
  taxIdLabel: string;
  serviceChargeRate: number;
  /**
   * The tenant's default credit period in days, for a customer with no terms of their own.
   *
   * A new invoice used to open with its due date equal to its issue date — "due on receipt" —
   * whatever terms the business actually sells on, and the ageing report then called the document
   * overdue the next morning.
   */
  defaultPaymentTermDays: number;
  /**
   * Today in the tenant's own time zone, `YYYY-MM-DD`: the date a new document opens with.
   *
   * The form used to take the BROWSER's date. A browser on UTC — or a person travelling — dated a
   * Dominican invoice the next day every evening after 20:00, while the stock movement and the
   * ledger, which use the tenant's clock, kept the right day.
   */
  today: string;
}

export interface PaginatedInvoices {
  items: ListedInvoice[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

/**
 * The sales-document lifecycle: build, issue, credit, collect.
 *
 * ## The shape of the rewrite
 *
 * A document is now built in two distinct steps, because conflating them was the source of several
 * defects at once:
 *
 * * **Building** computes the lines and totals and assigns an internal number. It consumes no
 *   fiscal numbering, moves no stock and posts nothing. This is what a draft is — previously every
 *   document was issued the moment it was created, so preparing one burned an e-NCF that the DGII
 *   then expected to receive.
 * * **Issuing** draws the fiscal number, moves the stock, posts the ledger entry and hands the
 *   document to the e-CF pipeline. All of it inside one transaction, so a document is never issued
 *   without its accounting, and its accounting never exists without the document.
 *
 * Amounts are never taken from the request. Prices and tax treatment come from the catalogue, the
 * arithmetic comes from `sales-tax.engine.ts`, and the request may only choose among options the
 * catalogue and the market actually allow.
 */
@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    @InjectRepository(Invoice)
    private readonly invoicesRepository: Repository<Invoice>,
    private readonly orgSettings: OrgSettingsService,
    private readonly exchangeRates: ExchangeRates,
    private readonly customersService: CustomersService,
    private readonly goods: GoodsOfSaleService,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    private readonly documentSequencesService: DocumentSequencesService,
    private readonly fiscalAdapterFactory: FiscalAdapterFactory,
    private readonly saasService: SaasService,
    private readonly signing: SigningReadinessService,
    private readonly posting: InvoicePostingService,
    private readonly i18n: I18nService,
    private readonly bookkeeping: TenantBookkeepingProvisioner,
    /** Decides what the buyer withholds, from the parties and the sale, not from the request. */
    private readonly withholdingResolver: WithholdingResolverService,
    /** Decides the rate where the market has no national one: the United States, Brazil. */
    private readonly taxDetermination: TaxDeterminationService,
    /** The customer's price list, the default list for the currency, then the catalogue. */
    private readonly prices: PriceResolver,
    /** The electronic regimes of every market but DO: outbox, transmission and verdict (FAC-EINV-01). */
    private readonly fiscalSubmissions: FiscalSubmissionService,
    /** Pre-printed documents of an electronic issuer only under a declared contingency (Decreto 587-24, art. 40.2). */
    private readonly contingencies: FiscalContingencyService,
    /** Goods set aside for the invoice: taken over from its quote, consumed or given back (INV-07). */
    private readonly reservations: StockReservationRegistry,
    /** The unit each line is in, and the stock units one of it holds (INV-14). */
    private readonly units: UnitConversionPort,
  ) {}

  /** Invoices whose regime submission was registered in this process, to transmit after commit. */
  private readonly regimeSubmissionsToSend = new Set<string>();

  // ── Creation ───────────────────────────────────────────────────────────────

  /**
   * Create a document. Issued immediately unless the caller asks for a draft.
   *
   * The e-CF transmission is triggered AFTER the transaction commits: a slow or unreachable DGII
   * must never roll back a sale that is already recorded.
   */
  async create(
    dto: CreateInvoiceDto,
    organizationId: string,
    actorUserId: string | null = null,
    options: {
      /**
       * The document this invoice fulfils, whose goods set aside pass to it in the same
       * transaction: the accepted quote it is made from (INV-07). Never from the request body.
       */
      takesReservationsOf?: { sourceType: string; sourceId: string };
    } = {},
  ): Promise<Invoice> {
    const issue = dto.issue !== false;

    const created = await this.dataSource.transaction(async (manager) => {
      const invoice = await this.buildDocument(dto, organizationId, manager);
      // Where it was issued: the branch asked for if the person may use it, else theirs, else the
      // headquarters; none for a company without branches. See `resolveDocumentBranch`.
      invoice.branchId = await resolveDocumentBranch(manager, organizationId, actorUserId, dto.branchId);
      invoice.externalReference = dto.externalReference ?? null;
      const saved = await manager.save(invoice);
      if (options.takesReservationsOf) {
        // Before issuing: the goods it takes are the ones its quote set aside, not anybody else's.
        await this.reservations.transfer(manager, organizationId, options.takesReservationsOf, {
          sourceType: 'invoice',
          sourceId: saved.id,
          reference: saved.invoiceNumber,
        });
      }
      if (!issue) {
        this.logger.log(`Borrador ${saved.invoiceNumber} creado.`);
        return saved;
      }
      return this.issueWithin(saved, dto.fiscalDocumentType ?? null, organizationId, manager);
    });

    // Every new invoice, draft or issued, is a business fact a process may start from.
    this.eventEmitter.emit(BUSINESS_EVENTS.INVOICE_CREATED, {
      organizationId,
      actorUserId,
      invoiceId: created.id,
      invoiceNumber: created.invoiceNumber,
      status: created.status,
      total: Number(created.total ?? 0),
      currencyCode: (created as { currencyCode?: string }).currencyCode ?? null,
      customerId: created.customer?.id ?? (created as { customerId?: string }).customerId ?? null,
      customerName: (created.customer as { companyName?: string } | undefined)?.companyName ?? null,
    });
    if (created.status !== InvoiceStatus.DRAFT) {
      this.eventEmitter.emit('invoice.issued', created);
      this.triggerFiscalTransmission(created);
    }
    return created;
  }

  /** Turn an existing draft into an issued document. */
  async issue(invoiceId: string, organizationId: string, type?: string): Promise<Invoice> {
    const issued = await this.dataSource.transaction(async (manager) => {
      // The draft, locked before its status is read. Six concurrent issues of one draft used to
      // all read DRAFT and all draw an NCF: the invoice kept the last and five fiscal numbers were
      // burned — a gap the DGII sees (audit 2026-10-31, INV-01). The second issuer now waits, then
      // reads ISSUED and is refused before reaching the numbering.
      await manager.query(
        `SELECT "id" FROM "invoices" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`,
        [invoiceId, organizationId],
      );
      const invoice = await manager.getRepository(Invoice).findOne({
        where: { id: invoiceId, organizationId },
        relations: ['lineItems', 'customer'],
      });
      if (!invoice) throw new NotFoundError('invoices.invoice_invoice_id_not_found', { invoiceId });
      if (invoice.status !== InvoiceStatus.DRAFT) {
        throw new ConflictError('invoices.document_invoice_number_has_already_issued', { invoiceNumber: invoice.invoiceNumber });
      }
      return this.issueWithin(invoice, type ?? null, organizationId, manager);
    });

    this.eventEmitter.emit('invoice.issued', issued);
    this.triggerFiscalTransmission(issued);
    return issued;
  }

  /**
   * What issuing this invoice would do, without doing it.
   *
   * Runs `issueWithin` — the real transition, not a re-derivation of it — inside a transaction that
   * is always rolled back, then reads the rows it wrote. A second function that worked out what
   * WOULD happen would be a second source of truth about money, and the two would drift.
   *
   * Nothing escapes the rollback: the fiscal number, the stock movement and both postings are
   * database writes, and the non-database effects (`invoice.issued`, the e-CF submission) are
   * emitted by `issue()` AFTER its transaction commits, so this path never reaches them.
   */
  async previewIssue(
    invoiceId: string,
    organizationId: string,
    type?: string,
  ): Promise<TransitionPreview> {
    const preconditions: Precondition[] = [];
    const effects: TransitionEffect[] = [];

    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();

    try {
      const manager = runner.manager;
      const invoice = await manager.getRepository(Invoice).findOne({
        where: { id: invoiceId, organizationId },
        relations: ['lineItems', 'customer'],
      });

      if (!invoice) throw new NotFoundError('invoices.invoice_invoice_id_not_found', { invoiceId });

      if (invoice.status !== InvoiceStatus.DRAFT) {
        preconditions.push({
          code: 'invoices.document_invoice_number_has_already_issued',
          status: 'failed',
          messageKey: 'invoices.document_invoice_number_has_already_issued',
          params: { invoiceNumber: invoice.invoiceNumber },
        });
        return { canExecute: false, preconditions, effects };
      }

      preconditions.push({
        code: 'invoices.precondition.draft',
        status: 'passed',
        messageKey: 'invoices.precondition.draft',
        params: {},
      });

      const issued = await this.issueWithin(invoice, type ?? null, organizationId, manager);

      // Everything below reads back what the real code just wrote, inside the doomed transaction.
      if (issued.fiscalNumber) {
        effects.push({
          kind: 'sequence',
          titleKey: 'invoices.effect.fiscal_number',
          value: issued.fiscalNumber,
          documentType: issued.fiscalDocumentType ?? undefined,
        });
        preconditions.push({
          code: 'invoices.precondition.sequence_available',
          status: 'passed',
          messageKey: 'invoices.precondition.sequence_available',
          params: { number: issued.fiscalNumber },
        });
      }

      for (const [entryId, titleKey] of [
        [issued.journalEntryId, 'invoices.effect.revenue_entry'],
        [issued.costJournalEntryId, 'invoices.effect.cost_entry'],
      ] as const) {
        if (!entryId) continue;
        const effect = await this.describeLedgerEffect(entryId, titleKey, manager);
        if (effect) effects.push(effect);
      }

      const movements = (issued.lineItems ?? []).filter((l) => l.productId && !l.isService);
      if (movements.length) {
        effects.push({
          kind: 'stock',
          titleKey: 'invoices.effect.stock',
          movements: movements.map((l) => ({
            productName: l.description ?? l.productId ?? '',
            quantity: Number(l.quantity),
          })),
        });
      }

      return { canExecute: true, preconditions, effects };
    } catch (error) {
      // A domain error IS the blocking precondition, phrased by the code that would have blocked it.
      if (isLocalizedError(error)) {
        preconditions.push({
          code: error.code,
          status: 'failed',
          messageKey: error.messageKey,
          params: error.params,
          remedy: remedyFor(error),
        });
        return { canExecute: false, preconditions, effects };
      }
      throw error;
    } finally {
      // Always. A preview that could commit would be the most expensive bug in the product.
      await runner.rollbackTransaction().catch(() => undefined);
      await runner.release().catch(() => undefined);
    }
  }

  /** One posted entry, expressed as debit/credit lines a person can read. */
  private async describeLedgerEffect(
    entryId: string,
    titleKey: string,
    manager: EntityManager,
  ): Promise<LedgerEffect | null> {
    // tenant-scope-guard-allow: el asiento que esta misma transacción acaba de contabilizar, por
    // su id. `journal_entries` lleva política de aislamiento, que es la red debajo.
    const entry = await manager.getRepository(JournalEntry).findOne({
      where: { id: entryId },
      relations: ['lines'],
    });
    if (!entry) return null;

    const accountIds = [...new Set((entry.lines ?? []).map((l) => l.accountId))];
    const accounts = accountIds.length
      ? await manager.getRepository(Account).find({ where: { id: In(accountIds) } })
      : [];
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const language = currentLanguage();

    const lines: LedgerEffectLine[] = (entry.lines ?? []).map((line) => {
      const account = byId.get(line.accountId);
      const name = account?.name;
      return {
        accountCode: account?.code ?? '',
        accountName:
          typeof name === 'string' ? name : (name?.[language] ?? Object.values(name ?? {})[0] ?? ''),
        debit: Number(line.debit ?? 0),
        credit: Number(line.credit ?? 0),
        description: line.description,
      };
    });

    return {
      kind: 'ledger',
      titleKey,
      currencyCode: entry.currencyCode ?? '',
      lines,
      totalDebit: lines.reduce((sum, l) => sum + l.debit, 0),
      totalCredit: lines.reduce((sum, l) => sum + l.credit, 0),
    };
  }

  /**
   * Everything that makes a document real, in the caller's transaction: plan limit, fiscal number,
   * stock movement and ledger posting.
   */
  private async issueWithin(
    invoice: Invoice,
    requestedType: string | null,
    organizationId: string,
    manager: EntityManager,
  ): Promise<Invoice> {
    // Counted at issuance, not at draft: a plan quota is about documents that exist fiscally.
    // A credit note is not metered. It corrects a sale already counted, and a voided invoice is
    // undone with one: refusing it when the quota is spent left a taxpayer unable to correct a
    // document — a fiscal obligation — until the next billing month (audit 2026-11-07, FAC-INV-01).
    if (invoice.type !== InvoiceType.CREDIT_NOTE) {
      await this.saasService.enforceLimit(manager, organizationId, SaasResource.INVOICES);
    }

    if (invoice.type === InvoiceType.INVOICE) await this.holdGoods(invoice, manager);
    const { assignment, countryCode } = await this.assignFiscalNumber(invoice, requestedType, organizationId, manager);

    invoice.fiscalNumber = assignment.fiscalNumber;
    invoice.fiscalDocumentType = assignment.documentType;
    invoice.fiscalNumberExpiresAt = assignment.expiresAt;
    invoice.fiscalSequence = assignment.sequence;
    invoice.fiscalSeries = assignment.series;
    invoice.fiscalAttributes = await this.issuedFiscalAttributes(invoice, organizationId, manager);

    // An electronic document that cannot be signed must not be issued: its number would be
    // consumed and the authority would never receive it. Checked before anything is written, so
    // the issue preview shows it as the blocking condition, with the way to fix it. In every market
    // whose regime signs with the company's certificate, not only the Dominican one.
    const owesTransmission =
      this.needsSignature(countryCode, assignment.documentType) && this.fiscalSubmissions.handles(countryCode);
    if (this.needsSignature(countryCode, assignment.documentType)) {
      await this.signing.assertReadyToSign(organizationId, manager);
    }
    // An electronic document nobody can transmit must not be issued either: its number would be
    // spent on a document the authority never receives (FAC-EINV-01). The channel is the
    // tenant's own (FAC-EINV-04), configured in settings.
    if (owesTransmission && !(await this.fiscalSubmissions.canTransmit(organizationId, countryCode as string, manager))) {
      throw new BadRequestError('invoices.transmission_not_configured', { country: countryCode });
    }

    invoice.issuedAt = new Date();
    invoice.status =
      invoice.type === InvoiceType.CREDIT_NOTE
        ? InvoiceStatus.CREDIT_NOTE
        : // Nothing is owed on a delivery free of charge, so nothing is pending: it is settled the
          // moment it exists, and no collection, reminder or aging ever reads it as a debt.
          invoice.consideration === 'GRATUITOUS'
          ? InvoiceStatus.PAID
          : InvoiceStatus.PENDING;

    if (invoice.type === InvoiceType.INVOICE) {
      await this.moveStockForIssue(invoice, manager);
      // Its goods have left, consuming what it had set aside; what it reserved and did not take
      // (a line removed or reduced in the draft) is given back now (INV-07).
      await this.reservations.settle(manager, organizationId, { sourceType: 'invoice', sourceId: invoice.id });
      const gratuitous = gratuitousTermsFor(invoice.consideration, countryCode);
      if (gratuitous) {
        // Against the cost the stock ledger has just relieved, not the one copied into the draft.
        assertGratuitousValueFloor(
          gratuitous,
          (invoice.lineItems ?? [])
            .filter((line) => line.productId && !line.isService)
            .map((line) => ({
              description: line.description ?? '',
              quantity: Number(line.quantity),
              taxableBase: Number(line.taxableBase),
              unitCost: Number(line.unitCost),
            })),
          Number(invoice.exchangeRate) || 1,
          await organizationBaseCurrency(manager, organizationId),
        );
      }
    }

    await this.posting.post(invoice, manager);
    const saved = await manager.save(invoice);

    // The outbox row commits with the invoice, in every market with a regime: the obligation to
    // transmit cannot be lost (see `FiscalSubmissionService.registerPending`). The Dominican e-CF
    // had a second outbox of its own until its regime became an adapter like the others.
    if (owesTransmission) {
      await this.fiscalSubmissions.registerPending(saved, countryCode as string, manager);
      // The document its regime will build, built now and checked against its rules and its schema
      // (QA-05): one it would refuse is not issued, and its number is not spent. The preview runs
      // this too, so it shows the refusal with its reasons before anything is confirmed.
      await this.fiscalSubmissions.assertIssuable(saved, manager);
      this.regimeSubmissionsToSend.add(saved.id);
    }
    await publishInvoiceEvent(manager, 'invoice.issued', saved);

    this.logger.log(
      `Documento ${saved.invoiceNumber}${saved.fiscalNumber ? ` / ${saved.fiscalNumber}` : ''} emitido ` +
        `por ${saved.total.toFixed(2)} ${saved.currencyCode}.`,
    );
    return saved;
  }

  /**
   * Draw the document's fiscal number and type, by its market's rule: what issuing does, and what
   * reissuing a document the authority rejected does when its number is spent (audit 2026-12-12,
   * N-02, `InvoiceRejectionService`). Writes nothing to the invoice; refuses, inside the caller's
   * transaction, whatever would make the number one the document may not carry.
   */
  async assignFiscalNumber(
    invoice: Invoice,
    requestedType: string | null,
    organizationId: string,
    manager: EntityManager,
  ): Promise<{ assignment: FiscalNumberAssignment; countryCode: string | null }> {
    const adapter = await this.fiscalAdapterFactory.getAdapter(organizationId, manager);

    // Which kind an invoice is issued as when nobody chose a type, and whether a chosen type is
    // one the company issues at all. A credit note follows the document it modifies instead.
    const organization = await manager
      .getRepository(Organization)
      .findOne({ where: { id: organizationId }, select: ['id', 'country', 'taxId'] });
    const countryCode = organization?.country ?? null;
    let emissionKind: EmissionKind | null = null;
    // A delivery free of charge travels only on the types its market names (F-07): the one asked
    // for must be one of them, and with none asked for it is the one the company issues now.
    const gratuitous = invoice.type === InvoiceType.INVOICE ? gratuitousTermsFor(invoice.consideration, countryCode) : null;
    if (invoice.type === InvoiceType.INVOICE) {
      const issuable = await this.issuableTypes(
        organizationId,
        countryCode,
        await this.fiscalToday(organizationId, manager),
        manager,
        invoice.branchId ?? null,
      );
      if (gratuitous) {
        if (requestedType) {
          assertGratuitousDocumentType(gratuitous, requestedType.toUpperCase());
        } else {
          requestedType = this.gratuitousTypeToIssue(gratuitous, countryCode, issuable);
        }
      }
      const asked = requestedType;
      if (asked && issuable.options.length && !issuable.options.some((o) => o.code === asked.toUpperCase())) {
        throw new BadRequestError('invoices.document_type_not_allowed_by_emission_mode', {
          type: requestedType,
        });
      }
      emissionKind = requestedType ? null : issuable.automaticKind;
    }

    // The same requirement the context reports, enforced where the number is drawn (QA R3-A11).
    if ((await this.issuableTypes(organizationId, countryCode, await this.fiscalToday(organizationId, manager), manager)).options.length > 0
      && !organization?.taxId?.trim()) {
      throw new BadRequestError('invoices.issuer_tax_id_required');
    }

    // A note follows the series of what it modifies, except for an issuer of electronic documents.
    const noteEmission =
      invoice.type === InvoiceType.INVOICE
        ? {}
        : noteEmissionOf(await this.contingencies.paperIssuing(organizationId, invoice.branchId ?? null, undefined, manager));

    let assignment: FiscalNumberAssignment;
    if (invoice.type === InvoiceType.CREDIT_NOTE) {
      assignment = await adapter.assignCreditNoteNumber({
        invoice,
        organizationId,
        manager,
        requestedType,
        ...noteEmission,
        originalInvoice: await this.requireOriginal(invoice, organizationId, manager),
      });
    } else if (invoice.type === InvoiceType.DEBIT_NOTE) {
      // A market whose regime cannot issue one through the product refuses it before a number is
      // drawn, rather than numbering a document its authority would reject (FAC-INV-05).
      if (!adapter.assignDebitNoteNumber) {
        throw new BadRequestError('invoices.debit_note_not_supported_in_market', {
          authority: fiscalAuthorityOf(countryCode),
          country: countryCode ?? '—',
        });
      }
      assignment = await adapter.assignDebitNoteNumber({
        invoice,
        organizationId,
        manager,
        requestedType,
        ...noteEmission,
        originalInvoice: await this.requireOriginal(invoice, organizationId, manager),
      });
    } else {
      assignment = await adapter.assignSalesNumber({ invoice, organizationId, manager, requestedType, emissionKind });
    }
    if (gratuitous) assertGratuitousDocumentType(gratuitous, assignment.documentType);

    // A pre-printed number of an electronic issuer, outside a declared contingency or past its
    // term, is refused here — inside the issuing transaction, so the number drawn is given back.
    await this.contingencies.assertPaperAllowed(organizationId, assignment.documentType, invoice.branchId ?? null, undefined, manager);
    if (invoice.type === InvoiceType.INVOICE) {
      await this.assertWithholdingMatchesEmission(invoice, organizationId, countryCode, assignment.documentType, manager);
    }

    return { assignment, countryCode };
  }

  /**
   * The type a delivery free of charge is issued as when nobody chose one: the first its market
   * allows that the company issues today, electronic or on paper as its emission mode decides.
   * Refused, naming the types allowed, when the company issues none of them.
   */
  private gratuitousTypeToIssue(
    terms: MarketGratuitousTransfer,
    countryCode: string | null,
    issuable: { options: Array<{ code: string }>; automaticKind: EmissionKind | null },
  ): string {
    const candidates = terms.documentTypes.filter((type) => issuable.options.some((option) => option.code === type));
    const chosen =
      candidates.find(
        (type) => !issuable.automaticKind || isElectronicDocumentType(countryCode, type) === (issuable.automaticKind === 'ELECTRONIC'),
      ) ?? candidates[0];
    if (!chosen) {
      throw new BadRequestError('invoices.gratuitous.document_type_not_allowed', {
        type: '',
        allowed: terms.documentTypes.join(', '),
      });
    }
    return chosen;
  }

  /**
   * The rate a sale bears in a market with no national rate — the United States, Brazil.
   *
   * Applied to every taxed line of the document, replacing whatever rate the request or the
   * catalogue carried. In these markets the rate is a property of **where the goods go**, not of
   * the product: the same item is 8.25 % in one Texas city and 6.25 % in another, and the seller
   * collects nothing at all in a state it is not registered in. Until now
   * `allowedTaxFractions` returned null for them and the client's number was stored verbatim.
   *
   * Returns null where the country's rate does come from a table, which is every other market.
   */
  private async determinedTaxRate(
    organizationId: string,
    countryCode: string | null,
    customer: Customer,
    organizationAddress: TaxDeterminationAddress | null,
    asOf: string,
  ): Promise<{ rate: number; determination: TaxDetermination } | null> {
    if (!this.taxDetermination.requiresDetermination(countryCode)) return null;

    const determination = await this.taxDetermination.determine({
      organizationId,
      destination: {
        countryCode: (customer.country ?? countryCode ?? '').toUpperCase(),
        stateCode: customer.stateOrProvince ?? null,
        city: customer.city ?? null,
        postalCode: customer.postalCode ?? null,
      },
      origin: organizationAddress,
      asOf,
    });

    if (determination.outcome === 'NOT_DETERMINABLE') {
      // Issuing here would be guessing the rate, which is what this replaces. The message names
      // what is missing — usually the buyer's state — so it can be fixed in one edit.
      throw new BadRequestError(
        determination.reasonKey ?? 'localization.tax_sale_could_not_determined',
        determination.reasonParams ?? {},
      );
    }

    return { rate: determination.rate, determination };
  }

  /**
   * The rates in the tenant's own tax catalogue, as fractions.
   *
   * The catalogue is seeded from the market's taxes at provisioning and editable afterwards,
   * and until now nothing in the calculation path read it: a tenant that added a reduced rate for
   * a specific good, or absorbed a rate decreed between releases, had it refused as a rate its
   * country does not levy. Two sources of truth for one fact, and the maintained one was dead.
   */
  private async tenantTaxRates(
    organizationId: string,
    manager: EntityManager,
    onDate?: string,
  ): Promise<number[]> {
    const taxes = await manager.getRepository(Tax).find({
      where: { organizationId },
      select: { id: true, rate: true, type: true, effectiveFrom: true, effectiveTo: true },
    });
    return taxes
      // A fixed-amount tax is not a rate (audit 2026-11-07, FAC-TX-01): «Fijo 50» used to admit a
      // 50 % ITBIS on any line.
      .filter((tax) => (tax.type ?? TaxType.PERCENTAGE) === TaxType.PERCENTAGE)
      // Only what is in force on the document's date (LOC-06).
      .filter((tax) => !onDate || ((!tax.effectiveFrom || tax.effectiveFrom <= onDate) && (!tax.effectiveTo || tax.effectiveTo >= onDate)))
      .map((tax) => Number(tax.rate) / 100)
      .filter((rate) => Number.isFinite(rate) && rate >= 0 && rate <= 1);
  }

  /**
   * Everything a document's tax validation needs for its date (audit 2026-11-07, SP-03): the
   * national rates in force on it, from `statutory_tax_rates`, and the tenant's own rates in force
   * on it. Never today's rates for yesterday's document.
   */
  private async taxRatesOn(
    organizationId: string,
    countryCode: string | null,
    date: string,
    manager: EntityManager,
  ): Promise<{ tenantTaxRates: number[]; statutoryTaxRates: number[] | null; taxDate: string }> {
    return {
      tenantTaxRates: await this.tenantTaxRates(organizationId, manager, date),
      statutoryTaxRates: await statutoryTaxRatesOn(manager, countryCode, date),
      taxDate: date,
    };
  }

  /**
   * What the document would come to, computed by the server.
   *
   * ## Why this endpoint exists
   *
   * The invoice form computed its own subtotal, discount, tax, service charge and withholding to
   * show the user a running total. The server has never accepted a total from the client, so the
   * books were never at risk — but it was a second implementation of the document arithmetic, and
   * it had already diverged: the client charged tax on the line subtotal *before* the document
   * discount, which is the defect this product spent a release fixing on the server. A user
   * therefore watched one figure while composing and was issued another.
   *
   * There is now one implementation. The form asks for the figures instead of deriving them, so
   * the number on screen while composing is the number that will be issued, including the parts a
   * client cannot know at all: the tax rate the catalogue carries for a product, the excise, and
   * what the buyer's regime withholds.
   *
   * Reads only. No numbering, no stock, no posting, nothing written.
   */
  async preview(dto: CreateInvoiceDto, organizationId: string): Promise<PreviewedDocument> {
    const manager = this.dataSource.manager;

    const organization = await manager.getRepository(Organization).findOne({
      where: { id: organizationId },
      select: ['id', 'country', 'state', 'city', 'postalCode'],
    });
    const customer = await this.customersService.findOne(dto.customerId, organizationId);
    const gratuitous = gratuitousTermsFor(dto.consideration, organization?.country ?? null);
    if (gratuitous) assertGratuitousRequest(dto);
    const { currencyCode, exchangeRate, baseCurrency } = await this.resolveCurrency(
      organizationId,
      dto.currencyCode,
      dto.issueDate,
    );

    const products = await this.loadProducts(dto.lineItems, organizationId, manager);
    const fixedTaxPerUnit = await this.fixedTaxesPerUnit(products, organizationId, toIsoDate(dto.issueDate), exchangeRate, manager);
    const excise = marketExcise(organization?.country ?? null);
    const electronic = await this.willIssueElectronically(
      organizationId,
      organization?.country ?? null,
      dto.fiscalDocumentType ?? null,
      manager,
      dto.branchId ?? null,
    );
    // Each line's unit, and the stock units one of it holds: prices, list tiers, fixed taxes and
    // costs are kept per stock unit and scale by it (INV-14).
    const lineUnits = await this.lineUnits(dto, organizationId);
    const listPrices = await this.listPrices(dto, organizationId, customer.id, currencyCode, manager, lineUnits);
    const standardRate = await standardSalesTaxRate(manager, organizationId);
    const determined = await this.determinedTaxRate(
      organizationId,
      organization?.country ?? null,
      customer,
      this.addressOf(organization),
      toIsoDate(dto.issueDate),
    );
    const taxInputs: TaxableLineInput[] = [];
    const resolved: ResolvedLine[] = [];
    for (const [index, lineDto] of dto.lineItems.entries()) {
      const line = this.resolveLine(lineDto, products, index, determined?.rate, standardRate, {
        listPrice: listPrices[index],
        catalogueApplies: currencyCode === baseCurrency,
        // A line whose excise the market computes takes no per-unit amount of the tenant's own.
        exciseUnitAmount: this.marketComputesExcise(excise, products, lineDto.productId) ? 0 : fixedTaxPerUnit.perUnit(lineDto.productId),
        unit: lineUnits[index],
      });
      this.applyMarketExcise(line, index, excise, {
        electronic,
        exchangeRate,
        specificRate: () => fixedTaxPerUnit.inBooks(lineDto.productId),
        date: toIsoDate(dto.issueDate),
      });
      resolved.push(line);
      taxInputs.push(this.taxInputOf(line));
    }

    // A delivery free of charge has no payment to withhold from: no regime is asked.
    const withholding = gratuitous ? NO_WITHHOLDING : await this.withholdingResolver.resolve(
      manager,
      organizationId,
      customer,
      resolved.some((line) => line.isService) ? 'SERVICES' : 'GOODS',
      {
        taxWithholdingRate: dto.taxWithholdingRate,
        incomeTaxWithholdingRate: dto.incomeTaxWithholdingRate,
        withholdingOverrideReason: dto.withholdingOverrideReason,
        documentDate: toIsoDate(dto.issueDate),
        // The Dominican State does not withhold its 5 % from an e-CF (Ley 32-23, art. 34; audit
        // 2026-12-12, H-06): whether this document will be electronic is part of the rule.
        electronicDocument: electronic,
      },
    );

    const computed = computeDocument({
      countryCode: organization?.country ?? null,
      currencyCode,
      ...(await this.taxRatesOn(organizationId, organization?.country ?? null, toIsoDate(dto.issueDate), manager)),
      lines: taxInputs,
      documentDiscountRate: dto.documentDiscountRate,
      serviceChargeRate: dto.serviceChargeRate,
      taxWithholdingRate: withholding.taxWithholdingRate,
      incomeTaxWithholdingRate: withholding.incomeTaxWithholdingRate,
    });
    return {
      ...computed,
      // Nobody owes a delivery free of charge.
      netReceivable: gratuitous ? 0 : computed.netReceivable,
      pricing: resolved.map((line) => ({
        unitPrice: line.unitPrice,
        priceListId: line.priceListId,
        listPrice: line.listPrice,
        unitOfMeasure: line.unitOfMeasure,
        stockFactor: line.stockFactor,
      })),
    };
  }

  /**
   * Build the document from the catalogue and the market's rules. Pure of side effects beyond
   * reading: no numbering, no stock, no posting.
   */
  private async buildDocument(
    dto: CreateInvoiceDto,
    organizationId: string,
    manager: EntityManager,
  ): Promise<Invoice> {
    const gaps = await this.bookkeeping.invoicingGaps(organizationId, manager);
    if (gaps.length > 0) {
      // `missing` is a list of `invoices.gaps.*` keys; the client translates each (QA A-17).
      throw new BadRequestError('invoices.organization_cannot_invoice_yet', { missing: gaps });
    }

    const organization = await manager.getRepository(Organization).findOne({
      where: { id: organizationId },
      // The seller's own address as well as its country: an origin-sourced state prices an
      // intrastate sale at the seller's rate, not the buyer's.
      select: ['id', 'country', 'state', 'city', 'postalCode'],
    });
    const customer = await this.customersService.findOne(dto.customerId, organizationId, manager);
    // A delivery free of charge, where the market offers one: refused here, before anything is
    // computed, when the request carries terms of a payment there is none of (F-07).
    const gratuitous = gratuitousTermsFor(dto.consideration, organization?.country ?? null);
    if (gratuitous) assertGratuitousRequest(dto);

    if (new Date(dto.dueDate) < new Date(dto.issueDate)) {
      throw new BadRequestError('invoices.due_date_cannot_earlier_than_issue');
    }

    const { currencyCode, exchangeRate, baseCurrency } = await this.resolveCurrency(
      organizationId,
      dto.currencyCode,
      dto.issueDate,
    );

    const products = await this.loadProducts(dto.lineItems, organizationId, manager);
    const fixedTaxPerUnit = await this.fixedTaxesPerUnit(products, organizationId, toIsoDate(dto.issueDate), exchangeRate, manager);
    const excise = marketExcise(organization?.country ?? null);
    const electronic = await this.willIssueElectronically(
      organizationId,
      organization?.country ?? null,
      dto.fiscalDocumentType ?? null,
      manager,
      dto.branchId ?? null,
    );
    // Each line's unit, and the stock units one of it holds: prices, list tiers, fixed taxes and
    // costs are kept per stock unit and scale by it (INV-14).
    const lineUnits = await this.lineUnits(dto, organizationId);
    const listPrices = await this.listPrices(dto, organizationId, customer.id, currencyCode, manager, lineUnits);
    const standardRate = await standardSalesTaxRate(manager, organizationId);
    const determined = await this.determinedTaxRate(
      organizationId,
      organization?.country ?? null,
      customer,
      this.addressOf(organization),
      toIsoDate(dto.issueDate),
    );

    const taxInputs: TaxableLineInput[] = [];
    const resolved: ResolvedLine[] = [];

    for (const [index, lineDto] of dto.lineItems.entries()) {
      const line = this.resolveLine(lineDto, products, index, determined?.rate, standardRate, {
        listPrice: listPrices[index],
        catalogueApplies: currencyCode === baseCurrency,
        // A line whose excise the market computes takes no per-unit amount of the tenant's own.
        exciseUnitAmount: this.marketComputesExcise(excise, products, lineDto.productId) ? 0 : fixedTaxPerUnit.perUnit(lineDto.productId),
        unit: lineUnits[index],
      });
      this.applyMarketExcise(line, index, excise, {
        electronic,
        exchangeRate,
        specificRate: () => fixedTaxPerUnit.inBooks(lineDto.productId),
        date: toIsoDate(dto.issueDate),
      });
      resolved.push(line);
      taxInputs.push(this.taxInputOf(line));
    }

    // ── Withholding ──────────────────────────────────────────────────────────
    //
    // Resolved on the server from the buyer's fiscal classification, the tenant's country and
    // what is being sold. It used to arrive on the request as any fraction between 0 and 1, with
    // nothing to compare it against — so the amount the buyer remits to the authority on the
    // seller's behalf, and which the seller then claims as a credit, was whatever the client sent.
    // A rate that differs from the regime is still accepted, but only with a stated reason, and it
    // is recorded on the document as an exception rather than passing as the rule.
    // A delivery free of charge has no payment to withhold from: no regime is asked.
    const withholding = gratuitous ? NO_WITHHOLDING : await this.withholdingResolver.resolve(
      manager,
      organizationId,
      customer,
      // Services when any line is one: every regime that distinguishes the two withholds on
      // services, so treating a mixed document as goods under-withholds.
      resolved.some((line) => line.isService) ? 'SERVICES' : 'GOODS',
      {
        taxWithholdingRate: dto.taxWithholdingRate,
        incomeTaxWithholdingRate: dto.incomeTaxWithholdingRate,
        withholdingOverrideReason: dto.withholdingOverrideReason,
        documentDate: toIsoDate(dto.issueDate),
        // The Dominican State does not withhold its 5 % from an e-CF (Ley 32-23, art. 34; audit
        // 2026-12-12, H-06): whether this document will be electronic is part of the rule.
        electronicDocument: electronic,
      },
    );

    const computed = computeDocument({
      countryCode: organization?.country ?? null,
      currencyCode,
      ...(await this.taxRatesOn(organizationId, organization?.country ?? null, toIsoDate(dto.issueDate), manager)),
      lines: taxInputs,
      documentDiscountRate: dto.documentDiscountRate,
      serviceChargeRate: dto.serviceChargeRate,
      taxWithholdingRate: withholding.taxWithholdingRate,
      incomeTaxWithholdingRate: withholding.incomeTaxWithholdingRate,
    });

    const lineItems = resolved.map((line, index) => {
      const c = computed.lines[index];
      const entity = manager.create(InvoiceLineItem, {
        productId: line.productId,
        description: line.description,
        sortOrder: index,
        quantity: line.quantity,
        unitOfMeasure: line.unitOfMeasure,
        stockFactor: line.stockFactor,
        lots: line.movesStock ? line.lots : null,
        price: line.unitPrice,
        priceListId: line.priceListId,
        listPrice: line.listPrice,
        discountRate: line.discountRate,
        discountAmount: c.discountAmount,
        lineSubtotal: c.subtotal,
        documentDiscountAmount: c.documentDiscountAmount,
        taxableBase: c.taxableBase,
        taxRate: c.taxRate,
        taxAmount: c.taxAmount,
        taxTreatment: c.taxTreatment,
        isService: c.isService,
        exciseAmount: c.exciseAmount,
        exciseUnitAmount: line.exciseUnitAmount,
        exciseDetails: this.exciseDetailsOf(c, line.exciseAttributes),
        // Snapshotted from the product, like the rate beside it: a document is a record of what
        // was declared, not a view over the catalogue as it stands today.
        fiscalCodes: line.fiscalCodes,
        unitCost: line.unitCost,
        creditedQuantity: 0,
      });
      return entity;
    });

    const invoiceNumber = await this.documentSequencesService.getNextNumber(
      organizationId,
      DocumentType.CUSTOMER_INVOICE,
      manager,
    );

    const costOfSale = roundToCurrency(
      resolved.reduce(
        (sum, line) => (line.movesStock ? sum + line.quantity * line.unitCost : sum),
        0,
      ),
      currencyCode,
    );

    // A delivery free of charge is paid by no method: its form of payment, wherever a market states
    // one, is the consideration itself (`Invoice.consideration`), never a method nobody used.
    const payment = gratuitous
      ? { kind: PaymentMethod.OTHER, code: null }
      : await this.resolvePaymentMethod(dto, organizationId, manager);
    // Owed by nobody: the database refuses a gratuitous document with a receivable at all.
    const netReceivable = gratuitous ? 0 : computed.netReceivable;

    return manager.create(Invoice, {
      organizationId,
      invoiceNumber,
      fiscalAttributes: this.statedFiscalAttributes(organization?.country ?? null, dto.fiscalAttributes),
      customerId: customer.id,
      // The buyer with the kind of document their identifier is (QA-04), as one snapshot.
      ...buyerSnapshotOf(customer),
      issueDate: dto.issueDate,
      dueDate: dto.dueDate,
      lineItems,
      subtotal: computed.subtotal,
      discountTotal: computed.discountTotal,
      taxedTotal: computed.taxedTotal,
      exemptTotal: computed.exemptTotal,
      goodsTotal: computed.goodsTotal,
      servicesTotal: computed.servicesTotal,
      tax: computed.tax,
      // Stored, not dropped. It is inside `total`, so an invoice carrying excise and recording it
      // nowhere produced a ledger entry out of balance by exactly that amount.
      excise: computed.excise,
      serviceCharge: computed.serviceCharge,
      taxWithheld: computed.taxWithheld,
      incomeTaxWithheld: computed.incomeTaxWithheld,
      // Which rule produced the withholding, so a filing can be traced back to it, and the reason
      // when the tenant overrode the rule. Without these the figure is unreconstructable: nothing
      // recorded which regime, if any, it was supposed to come from.
      withholdingRegimeCodes: withholding.regimeCodes,
      withholdingOverrideReason: withholding.override?.reason ?? null,
      // What was stated, so a draft edited later is rebuilt from the same terms (see the columns).
      withholdingOverrideTaxRate: withholding.override ? withholding.taxWithholdingRate : null,
      withholdingOverrideIncomeTaxRate: withholding.override ? withholding.incomeTaxWithholdingRate : null,
      documentDiscountRate: dto.documentDiscountRate ?? 0,
      serviceChargeRate: dto.serviceChargeRate ?? 0,
      // Which jurisdictions produced the rate, so a return can be filed per jurisdiction and a
      // sale correctly left untaxed for want of nexus is distinguishable from one nobody taxed.
      taxDetermination: determined
        ? {
            outcome: determined.determination.outcome,
            rate: determined.determination.rate,
            source: determined.determination.source,
            components: determined.determination.components,
            reasonKey: determined.determination.reasonKey,
          }
        : null,
      total: computed.total,
      netReceivable,
      balance: netReceivable,
      creditedTotal: 0,
      status: InvoiceStatus.DRAFT,
      type: InvoiceType.INVOICE,
      consideration: gratuitous ? 'GRATUITOUS' : 'ONEROUS',
      paymentMethod: payment.kind,
      paymentMethodCode: payment.code,
      notes: dto.notes,
      currencyCode,
      exchangeRate,
      // Rounded to the BASE currency's minor unit, because that is the currency it is measured in.
      // Rounding it to the document's scale gives a USD invoice into Chilean books two decimals
      // CLP does not have, and a CLP invoice into dollar books a whole peso of lost precision.
      totalInBaseCurrency: convertToCurrency(computed.total, exchangeRate, baseCurrency),
      costOfSale,
    });
  }

  /**
   * How the document is paid: the company's own method when the request names one, else the
   * settlement kind it states or the one its dates imply.
   *
   * A company outside the Dominican Republic keeps its own payment methods (ACH, Zelle — QA C-06),
   * and the invoice records which one by its code. The settlement KIND is still what every
   * e-invoicing adapter maps to its authority's code, so it is taken from the method itself rather
   * than from the request: a request saying «ZELLE, paid in cash» is answered «ZELLE, a transfer».
   * A retired or unknown code is refused, not silently replaced.
   */
  private async resolvePaymentMethod(
    dto: CreateInvoiceDto,
    organizationId: string,
    manager: EntityManager,
  ): Promise<{ kind: PaymentMethod; code: string | null }> {
    const code = dto.paymentMethodCode?.trim().toUpperCase();
    if (!code) return { kind: dto.paymentMethod ?? this.inferPaymentMethod(dto), code: null };

    const [method]: Array<{ kind: PaymentMethod }> = await manager.query(
      `SELECT "kind" FROM "payment_methods" WHERE "organization_id" = $1 AND "code" = $2 AND "is_active"`,
      [organizationId, code],
    );
    if (!method) throw new BadRequestError('invoices.payment_method_code_unknown', { code });
    return { kind: method.kind, code };
  }

  // ── Line resolution ────────────────────────────────────────────────────────

  /**
   * What the applicable price list says for each line, by index (FAC-PL-01). A free-text line,
   * or one the list does not carry, gets `undefined` and the catalogue applies.
   */
  private async listPrices(
    dto: CreateInvoiceDto,
    organizationId: string,
    customerId: string,
    currencyCode: string,
    manager: EntityManager,
    lineUnits: ReadonlyArray<ResolvedUnit>,
  ): Promise<Array<ResolvedPrice | undefined>> {
    // A list's tiers and prices are per stock unit: ten boxes of 24 reach the 240-piece tier.
    const queries = dto.lineItems
      .map((line, index) => ({ index, productId: line.productId, quantity: toStockQuantity(Number(line.quantity), lineUnits[index]?.factor) }))
      .filter((q): q is { index: number; productId: string; quantity: number } => Boolean(q.productId));
    const out: Array<ResolvedPrice | undefined> = new Array(dto.lineItems.length).fill(undefined);
    if (queries.length === 0) return out;
    const resolved = await this.prices.resolve(
      organizationId,
      { customerId, currencyCode, date: toIsoDate(dto.issueDate) },
      queries,
      manager,
    );
    resolved.forEach((price, i) => {
      if (price.unitPrice !== null) out[queries[i].index] = price;
    });
    return out;
  }

  /**
   * The unit of each line, and the stock units one of it holds (INV-14): the line's own unit, else
   * the product's sales unit, else its stock unit. Refused when a product line names a unit that
   * does not convert to the one the product is stocked in.
   */
  private lineUnits(dto: CreateInvoiceDto, organizationId: string): Promise<ResolvedUnit[]> {
    return this.units.resolve(
      organizationId,
      dto.lineItems.map((line) => ({ productId: line.productId ?? null, unitOfMeasure: line.unitOfMeasure, purpose: 'sales' as const })),
    );
  }

  /**
   * The fixed tax each product carries per unit, in the document's currency (FAC-TX-01).
   *
   * A product names a row of the tenant's catalogue; the amount there is in the books' currency, so
   * a dollar invoice charges it at the document's rate. Only a FIXED tax in force on the document's
   * date may be charged: one that is not is refused, never charged at a stale amount or skipped.
   */
  private async fixedTaxesPerUnit(
    products: Map<string, Product>,
    organizationId: string,
    date: string,
    exchangeRate: number,
    manager: EntityManager,
  ): Promise<{
    /** In the document's currency. */
    perUnit: (productId: string | null | undefined) => number;
    /** In the books' currency, as the catalogue states it; null when the product names none. */
    inBooks: (productId: string | null | undefined) => number | null;
  }> {
    const ids = [...new Set([...products.values()].map((p) => p.exciseTaxId).filter((id): id is string => Boolean(id)))];
    const amounts = new Map<string, number>();
    const booked = new Map<string, number>();
    const outOfForce = new Map<string, string>();
    if (ids.length > 0) {
      const taxes = await manager.getRepository(Tax).find({ where: { id: In(ids), organizationId } });
      for (const tax of taxes) {
        if ((tax.type ?? TaxType.PERCENTAGE) !== TaxType.FIXED) {
          throw new BadRequestError('invoices.fixed_tax_not_fixed', { tax: tax.name });
        }
        if ((tax.effectiveFrom && tax.effectiveFrom > date) || (tax.effectiveTo && tax.effectiveTo < date)) {
          // Refused when it is used, not when it is merely named: the market's official catalogue
          // may be what prices the line on this date.
          outOfForce.set(tax.id, tax.name);
        }
        amounts.set(tax.id, Number(tax.rate) / (exchangeRate > 0 ? exchangeRate : 1));
        booked.set(tax.id, Number(tax.rate));
      }
      const missing = ids.filter((id) => !amounts.has(id));
      if (missing.length > 0) throw new BadRequestError('invoices.fixed_tax_not_found');
    }
    const taxOf = (productId: string | null | undefined) => {
      const taxId = productId ? products.get(productId)?.exciseTaxId : null;
      const stale = taxId ? outOfForce.get(taxId) : undefined;
      if (stale !== undefined) throw new BadRequestError('invoices.fixed_tax_not_in_force', { tax: stale, date });
      return taxId;
    };
    return {
      perUnit: (productId) => {
        const taxId = taxOf(productId);
        return taxId ? (amounts.get(taxId) ?? 0) : 0;
      },
      inBooks: (productId) => {
        const taxId = taxOf(productId);
        return taxId ? (booked.get(taxId) ?? null) : null;
      },
    };
  }

  /**
   * The line's excise as its market computes it, by the authority's codes (audit 2026-12-12, N-03).
   *
   * Where the market computes excises (the Dominican ISC of Table I) and the product names a code,
   * the market's components replace the tenant's own rate and fixed amount: the fixed tax the
   * product names is then the specific amount in force, which the market multiplies by the degrees,
   * the volume and the reference quantity, never by the quantity alone. A product that carries an
   * excise of the tenant's own and no code cannot be stated on an electronic document of a market
   * that requires the code, and is refused before anything is numbered.
   */
  private applyMarketExcise(
    line: ResolvedLine,
    index: number,
    excise: MarketExcise | undefined,
    context: { electronic: boolean; exchangeRate: number; specificRate: () => number | null; date: string },
  ): void {
    if (!excise) return;
    const attributes = line.fiscalCodes ?? {};
    if (!excise.appliesTo(attributes)) {
      if (context.electronic && (line.exciseRate > 0 || line.exciseUnitAmount > 0)) {
        throw new BadRequestError('invoices.excise.product_needs_authority_code', { line: index + 1, description: line.description });
      }
      return;
    }
    // The authority's rates are per unit of the product as catalogued — per bottle, per litre —
    // so a line in another unit (a case of 12) is computed in stock units and its per-unit amounts
    // brought back to the line's unit (INV-14).
    const factor = line.stockFactor > 0 ? line.stockFactor : 1;
    const result = excise.compute({
      attributes,
      quantity: toStockQuantity(line.quantity, factor),
      unitPrice: factor === 1 ? line.unitPrice : line.unitPrice / factor,
      unitOfMeasure: factor === 1 ? line.unitOfMeasure : line.stockUnit,
      // The tenant's fixed tax is read (and held to its validity) only for a date the market's
      // official catalogue of specific amounts does not cover (audit 2026-12-13, R-07).
      specificRate: this.officialCatalogueCovers(excise, context.date) ? null : context.specificRate(),
      date: context.date,
      exchangeRate: context.exchangeRate > 0 ? context.exchangeRate : 1,
      line: index + 1,
    });
    if (!result.ok) {
      throw new BadRequestError(result.messageKey, { ...(result.params ?? {}), line: index + 1 });
    }
    line.exciseRate = 0;
    line.exciseUnitAmount = 0;
    line.exciseComponents =
      factor === 1
        ? result.components
        : result.components.map((component) => ({ ...component, perUnitAmount: perLineUnit(component.perUnitAmount, factor) }));
    line.exciseAttributes = result.attributes;
  }

  /** Whether the market computes this product's excise by the authority's codes. */
  private marketComputesExcise(excise: MarketExcise | undefined, products: Map<string, Product>, productId: string | null | undefined): boolean {
    if (!excise || !productId) return false;
    return excise.appliesTo(this.fiscalCodesOf(products.get(productId)) ?? {});
  }

  /** Whether the market's official catalogue of specific excise amounts covers this date. */
  private officialCatalogueCovers(excise: MarketExcise, date: string): boolean {
    const coverage = excise.specificCoverage?.();
    return Boolean(coverage && coverage.from <= date && date <= coverage.to);
  }

  private taxInputOf(line: ResolvedLine): TaxableLineInput {
    return {
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountRate: line.discountRate,
      taxTreatment: line.taxTreatment,
      taxRate: line.taxRate,
      ...(line.exciseComponents
        ? { exciseComponents: line.exciseComponents }
        : { exciseRate: line.exciseRate, exciseUnitAmount: line.exciseUnitAmount }),
      isService: line.isService,
    };
  }

  /** What the line records of its excises by code, or null when they are the tenant's own. */
  private exciseDetailsOf(computed: ComputedLine, attributes: Record<string, string | number> | null): LineExciseDetails | null {
    if (!attributes) return null;
    return { excises: computed.excises, attributes };
  }

  private async loadProducts(
    lines: InvoiceLineDto[],
    organizationId: string,
    manager: EntityManager,
  ): Promise<Map<string, Product>> {
    const ids = Array.from(new Set(lines.map((l) => l.productId).filter(Boolean))) as string[];
    if (ids.length === 0) return new Map();

    const products = await manager
      .getRepository(Product)
      .find({ where: { id: In(ids), organizationId } });

    const map = new Map(products.map((p) => [p.id, p]));
    const missing = ids.filter((id) => !map.has(id));
    if (missing.length > 0) {
      throw new BadRequestError('invoices.product_p1_not_found_p2_catalogue', { p1: missing.length > 1 ? 's' : '', p2: missing.length > 1 ? 's' : '', p3: missing.join(', ') });
    }
    return map;
  }

  /**
   * Turn a request line into a priced, classified line.
   *
   * The tax RATE is derived here, from the catalogue, and the request may only override the
   * TREATMENT (an export sale of a normally taxed good, say). Taking the rate from the client made
   * it impossible to distinguish an exempt item from a taxable one billed at zero.
   */
  private resolveLine(
    dto: InvoiceLineDto,
    products: Map<string, Product>,
    index: number,
    /**
     * The rate the destination's jurisdictions levy, in a market with no national rate.
     *
     * When present it replaces the product's and the request's: in the United States the rate is a
     * property of where the goods go, not of the item, and the same product is 8.25 % in one Texas
     * city and 6.25 % in another.
     */
    determinedRate?: number,
    /** The tenant's standard rate, for a taxed product that carries none. */
    standardRate?: number,
    pricing: {
      /** What the applicable price list says for this line, if anything. */
      listPrice?: ResolvedPrice;
      /**
       * Whether the catalogue price may stand in for a missing one. The catalogue is kept in the
       * base currency; billing its figure as dollars on a dollar invoice charged 58 times too
       * little (or too much). In another currency a line needs its own price or a list's.
       */
      catalogueApplies: boolean;
      /** The product's fixed tax per unit, already in the document's currency (FAC-TX-01). */
      exciseUnitAmount?: number;
      /**
       * The line's unit and the stock units one of it holds (INV-14). The catalogue's and the
       * list's price, the fixed tax and the cost are per stock unit; the line's are per its unit.
       */
      unit?: ResolvedUnit;
    } = { catalogueApplies: true },
  ): ResolvedLine {
    const product = dto.productId ? products.get(dto.productId) : undefined;

    const description = (dto.description ?? product?.name ?? '').trim();
    if (!description) {
      throw new BadRequestError('invoices.line_p1_needs_description_product_from', { p1: index + 1 });
    }

    const factor = pricing.unit?.factor ?? 1;
    const listedPerStockUnit = pricing.listPrice?.unitPrice ?? null;
    const listed = listedPerStockUnit === null ? null : perLineUnit(listedPerStockUnit, factor);
    const unitPrice =
      dto.unitPrice ??
      listed ??
      (pricing.catalogueApplies && product ? perLineUnit(Number(product.price ?? NaN), factor) : NaN);
    if (!Number.isFinite(unitPrice)) {
      throw new BadRequestError('invoices.line_p1_has_no_price_enter', { p1: index + 1 });
    }

    const isService = dto.isService ?? product?.kind === ProductKind.SERVICE;
    const treatment = dto.taxTreatment ?? this.treatmentOf(product);
    // Same rule as the till (`effectiveProductTaxRate`): a taxed product with no rate of its own
    // is taxed at the tenant's standard rate, never at zero.
    const productRate = Number(product?.taxRate ?? 0);
    const taxRate =
      treatment === TaxTreatment.TAXED
        ? (determinedRate ??
          dto.taxRate ??
          (productRate > 0 ? productRate : (standardRate ?? 0)))
        : 0;

    return {
      productId: product?.id ?? null,
      description,
      quantity: dto.quantity,
      unitPrice,
      priceListId: listed !== null ? (pricing.listPrice?.priceListId ?? null) : null,
      listPrice: listed,
      discountRate: dto.discountRate ?? 0,
      taxTreatment: treatment,
      taxRate,
      exciseRate: Number(product?.exciseRate ?? 0),
      exciseUnitAmount: perLineUnit(pricing.exciseUnitAmount ?? 0, factor),
      exciseComponents: null,
      exciseAttributes: null,
      fiscalCodes: this.fiscalCodesOf(product),
      isService,
      unitOfMeasure: pricing.unit?.unitOfMeasure ?? dto.unitOfMeasure ?? product?.unitOfMeasure ?? 'UND',
      stockUnit: pricing.unit?.stockUnit ?? product?.unitOfMeasure ?? 'UND',
      stockFactor: factor,
      lots: normaliseDocumentLots(dto.lots),
      unitCost: perLineUnit(Number(product?.cost ?? 0), factor),
      // Only a stocked good moves inventory. A service, or a free-text concept, does not.
      movesStock: Boolean(product) && !isService && product?.kind === ProductKind.GOOD,
    };
  }

  /**
   * The catalogue values a document line must carry in the tenant's market.
   *
   * `fiscalItemCode` predates this and is the Mexican `ClaveProdServ` under an older name; it is
   * folded in so a product configured before the map existed keeps working.
   */
  private fiscalCodesOf(product: Product | undefined): Record<string, string> | null {
    if (!product) return null;
    const codes = { ...(product.fiscalCodes ?? {}) };
    if (product.fiscalItemCode && !codes['claveProdServ']) {
      codes['claveProdServ'] = product.fiscalItemCode;
    }
    return Object.keys(codes).length > 0 ? codes : null;
  }

  /** The seller's own address, for the states that source an intrastate sale to it. */
  private addressOf(organization: Organization | null): TaxDeterminationAddress | null {
    if (!organization?.country) return null;
    return {
      countryCode: organization.country.toUpperCase(),
      stateCode: organization.state ?? null,
      city: organization.city ?? null,
      postalCode: organization.postalCode ?? null,
    };
  }

  private treatmentOf(product: Product | undefined): TaxTreatment {
    const raw = (product?.taxTreatment ?? TaxTreatment.TAXED) as TaxTreatment;
    return Object.values(TaxTreatment).includes(raw) ? raw : TaxTreatment.TAXED;
  }

  /** A document due after its issue date is sold on credit; same-day is a cash sale. */
  private inferPaymentMethod(dto: CreateInvoiceDto): PaymentMethod {
    return dto.dueDate > dto.issueDate ? PaymentMethod.CREDIT : PaymentMethod.CASH;
  }

  // ── Currency ───────────────────────────────────────────────────────────────

  /**
   * Resolve the document currency and its rate to the tenant's functional currency.
   *
   * `exchange_rates.rate` is stored as units of `toCurrency` per 1 `fromCurrency` (base →
   * transaction). `Invoice.exchangeRate` is documented as the rate FROM the transaction currency TO
   * the base currency, so it is the inverse; multiplying by the raw rate inflated the base-currency
   * total by rate².
   */
  private async resolveCurrency(
    organizationId: string,
    requested: string | undefined,
    issueDate: string,
  ): Promise<{ currencyCode: string; exchangeRate: number; baseCurrency: string }> {
    const baseCurrency = await organizationBaseCurrency(this.dataSource.manager, organizationId);
    const currencyCode = (requested || baseCurrency).toUpperCase();

    if (currencyCode === baseCurrency) {
      return { currencyCode, exchangeRate: 1, baseCurrency };
    }

    // Through the resolver, not a direct row lookup. The lookup asked only for a
    // `base → transaction` row and inverted it, so a tenant holding the pair the other way round —
    // the common case, since providers quote against the dollar — got "no rate found" for a
    // currency it had rates for, and a tenant with neither leg on file (COP books, EUR invoice)
    // could never be served at all. The resolver tries direct, inverse and a cross through the
    // dollar, and returns the rate in the direction asked for.
    const rateType = await this.exchangeRates.rateTypeFor(organizationId);
    const exchangeRate = await this.exchangeRates.rateFor(
      currencyCode,
      baseCurrency,
      issueDate,
      undefined,
      rateType,
    );

    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new BadRequestError('invoices.exchange_rate_configured_currency_code_not', { currencyCode });
    }
    return { currencyCode, exchangeRate, baseCurrency };
  }

  // ── Stock ──────────────────────────────────────────────────────────────────

  /** The goods of a document held before its number and its entries: see `StockLedgerService.hold`. */
  holdGoods(document: Pick<Invoice, 'organizationId' | 'lineItems'>, manager: EntityManager): Promise<void> {
    const productIds = (document.lineItems ?? []).filter((line) => !line.isService).map((line) => line.productId);
    return this.goods.hold(manager, document.organizationId, productIds);
  }

  /**
   * The goods of an undone document back on the shelf of the branch that sold them: every stocked
   * line, whole. A cancellation's, and an annulment after the authority's rejection's
   * (`InvoiceRejectionService`), in the caller's transaction.
   */
  async returnGoods(invoice: Invoice, sourceType: string, manager: EntityManager): Promise<void> {
    for (const line of invoice.lineItems ?? []) {
      if (!line.productId || line.isService) continue;
      await this.goods.increaseStock(line.productId, Number(line.quantity), manager, invoice.organizationId, {
        place: { branchId: invoice.branchId },
        type: 'SALE_RETURN',
        reference: invoice.fiscalNumber ?? invoice.invoiceNumber,
        sourceType,
        sourceId: invoice.id,
        stockFactor: Number(line.stockFactor) || 1,
        // The very lots the invoice took come back (V4).
        reverseOf: { sourceType: 'invoice', sourceId: invoice.id },
      });
    }
  }

  /**
   * Goods out of the document's branch, at the cost the stock ledger relieves them at: an issue's,
   * and the goods a rejected credit note had brought back, leaving again when it is annulled.
   */
  async relieveStock(
    document: Pick<Invoice, 'id' | 'organizationId' | 'branchId' | 'fiscalNumber' | 'invoiceNumber'>,
    productId: string,
    quantity: number,
    sourceType: string,
    manager: EntityManager,
    reservations?: 'honour' | 'override',
    /** Stock units in one unit of `quantity` (INV-14); the unit cost returned is per that unit. */
    stockFactor = 1,
    /**
     * The lots the line names (in its unit), or the document whose lots leave again (V4). Neither,
     * the lots that expire first.
     */
    lots: { lots?: ReadonlyArray<DocumentLot> | null; reverseOf?: { sourceType: string; sourceId: string } } = {},
  ): Promise<{ unitCost: number }> {
    return this.goods.decreaseStock(productId, quantity, manager, document.organizationId, {
      place: { branchId: document.branchId },
      type: 'SALE_DISPATCH',
      reference: document.fiscalNumber ?? document.invoiceNumber,
      sourceType,
      sourceId: document.id,
      reservations,
      stockFactor,
      lots: lots.lots,
      reverseOf: lots.reverseOf,
    });
  }

  private async moveStockForIssue(invoice: Invoice, manager: EntityManager): Promise<void> {
    let costOfSale = 0;
    let movedAny = false;
    for (const line of invoice.lineItems ?? []) {
      if (!line.productId || line.isService) continue;
      movedAny = true;
      // The cost of sale is what the stock ledger relieved, AT ISSUANCE — not the product cost
      // copied when the draft was saved. A receipt or a revaluation between the two used to leave
      // the inventory account at 160,00 while stock × cost said 150,00 (audit 2026-10-31,
      // inventory INV-01). The line keeps the cost it actually left at, for the credit note that
      // will one day bring it back.
      const relieved = await this.relieveStock(
        invoice,
        line.productId,
        line.quantity,
        'invoice',
        manager,
        undefined,
        Number(line.stockFactor) || 1,
        // The lots or serial numbers the line names; none, the ones that expire first (V4).
        { lots: line.lots },
      );
      line.unitCost = relieved.unitCost;
      costOfSale += line.quantity * relieved.unitCost;
    }
    if (movedAny) {
      invoice.costOfSale = roundToCurrency(costOfSale, invoice.currencyCode);
    }
  }

  // ── Drafts ─────────────────────────────────────────────────────────────────

  /** Replace the contents of a draft. Issued documents are immutable by law and by design. */
  async updateDraft(
    invoiceId: string,
    dto: UpdateInvoiceDraftDto,
    organizationId: string,
    actorUserId: string | null = null,
  ): Promise<Invoice> {
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Invoice);
      // Locked before its status is read, as `issue` does. Without it an edit and an issue of the
      // same draft raced: the edit read DRAFT, the issue committed, and the edit then replaced the
      // lines and totals of a document that already carried a fiscal number and a posted entry.
      await manager.query(
        `SELECT "id" FROM "invoices" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`,
        [invoiceId, organizationId],
      );
      const existing = await repo.findOne({
        where: { id: invoiceId, organizationId },
        relations: ['lineItems'],
      });
      if (!existing) throw new NotFoundError('invoices.invoice_invoice_id_not_found', { invoiceId });
      if (existing.status !== InvoiceStatus.DRAFT) {
        throw new ConflictError('invoices.only_draft_can_edited_issued_document');
      }

      const rebuilt = await this.buildDocument(dto, organizationId, manager);
      // Keep identity and numbering; replace contents.
      await manager.getRepository(InvoiceLineItem).delete({ invoiceId: existing.id });

      Object.assign(existing, {
        customerId: rebuilt.customerId,
        ...buyerSnapshotFrom(rebuilt),
        issueDate: rebuilt.issueDate,
        dueDate: rebuilt.dueDate,
        lineItems: rebuilt.lineItems,
        subtotal: rebuilt.subtotal,
        discountTotal: rebuilt.discountTotal,
        taxedTotal: rebuilt.taxedTotal,
        exemptTotal: rebuilt.exemptTotal,
        goodsTotal: rebuilt.goodsTotal,
        servicesTotal: rebuilt.servicesTotal,
        tax: rebuilt.tax,
        excise: rebuilt.excise,
        serviceCharge: rebuilt.serviceCharge,
        taxWithheld: rebuilt.taxWithheld,
        incomeTaxWithheld: rebuilt.incomeTaxWithheld,
        total: rebuilt.total,
        netReceivable: rebuilt.netReceivable,
        balance: rebuilt.netReceivable,
        consideration: rebuilt.consideration,
        paymentMethod: rebuilt.paymentMethod,
        paymentMethodCode: rebuilt.paymentMethodCode,
        notes: rebuilt.notes,
        currencyCode: rebuilt.currencyCode,
        exchangeRate: rebuilt.exchangeRate,
        totalInBaseCurrency: rebuilt.totalInBaseCurrency,
        costOfSale: rebuilt.costOfSale,
        fiscalAttributes: rebuilt.fiscalAttributes,
        withholdingRegimeCodes: rebuilt.withholdingRegimeCodes,
        withholdingOverrideReason: rebuilt.withholdingOverrideReason,
        withholdingOverrideTaxRate: rebuilt.withholdingOverrideTaxRate,
        withholdingOverrideIncomeTaxRate: rebuilt.withholdingOverrideIncomeTaxRate,
        taxDetermination: rebuilt.taxDetermination,
        documentDiscountRate: rebuilt.documentDiscountRate,
        serviceChargeRate: rebuilt.serviceChargeRate,
        branchId: await reassignDocumentBranch(manager, organizationId, actorUserId, existing.branchId, dto.branchId),
      });

      return manager.save(existing);
    });
  }

  /** Discard a draft. It consumed no fiscal numbering, so nothing needs to be declared. */
  async discardDraft(invoiceId: string, organizationId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      // Locked, so an issue racing the discard either wins (and the discard is refused) or waits.
      await manager.query(`SELECT "id" FROM "invoices" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [
        invoiceId,
        organizationId,
      ]);
      const invoice = await manager.findOne(Invoice, { where: { id: invoiceId, organizationId } });
      if (!invoice) throw new NotFoundError('invoices.invoice_invoice_id_not_found', { invoiceId });
      if (invoice.status !== InvoiceStatus.DRAFT) {
        throw new ConflictError('invoices.issued_document_not_deleted_void_with');
      }
      // The goods it held for the customer are free again, in the same step (INV-07).
      await this.reservations.release(manager, organizationId, { sourceType: 'invoice', sourceId: invoiceId }, 'discarded');
      await manager.delete(Invoice, { id: invoiceId, organizationId });
    });
  }

  // ── Credit notes ───────────────────────────────────────────────────────────

  /**
   * Credit part or all of an issued invoice.
   *
   * ## What this fixes
   *
   * The previous implementation validated each requested quantity against the ORIGINAL line and
   * kept no record of what had already been credited, so ten partial notes could each credit the
   * full quantity. A partial note also left the invoice's balance untouched — the customer returned
   * goods and still owed the full amount — and the code said so: "Let's keep it simple".
   *
   * Now every line carries `creditedQuantity`, the invoice carries `creditedTotal`, both are
   * checked before the note is built, and the note reduces the outstanding balance.
   */
  async createCreditNote(dto: CreateCreditNoteDto, organizationId: string): Promise<Invoice> {
    const created = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Invoice);

      // Serialise concurrent credit notes against the same invoice: two of them checking the
      // remaining creditable amount at once would both pass and together over-credit it. The lock
      // is taken on the invoice row alone — `FOR UPDATE` cannot be applied to the nullable side of
      // the outer joins that loading the relations produces.
      await repo
        .createQueryBuilder('invoice')
        .where('invoice.id = :id', { id: dto.invoiceId })
        .andWhere('invoice.organizationId = :organizationId', { organizationId })
        .setLock('pessimistic_write')
        .getOne();

      const original = await repo.findOne({
        where: { id: dto.invoiceId, organizationId },
        relations: ['lineItems', 'customer'],
      });

      if (!original) {
        throw new NotFoundError('invoices.original_invoice_invoice_id_not_found', { invoiceId: dto.invoiceId });
      }
      if (original.status === InvoiceStatus.DRAFT) {
        throw new BadRequestError('invoices.draft_not_credited_delete_edit_directly');
      }
      if (original.status === InvoiceStatus.VOID) {
        throw new ConflictError('invoices.invoice_has_already_voided_full');
      }
      if (original.type !== InvoiceType.INVOICE) {
        throw new BadRequestError('invoices.only_invoice_can_credited');
      }
      await this.assertModifiable(original, organizationId, manager);

      const selections = this.resolveCreditSelections(original, dto);
      const isFullCredit = this.isFullCredit(original, selections);
      const baseCurrency = await organizationBaseCurrency(manager, organizationId);

      const creditCountry = (
        await manager
          .getRepository(Organization)
          .findOne({ where: { id: organizationId }, select: ['id', 'country'] })
      )?.country;
      // The credit note's own date, in the TENANT's zone. Taken from the server clock in UTC, a
      // note raised in Santo Domingo after 20:00 was dated tomorrow — and a note dated after the
      // period close lands in a month the taxpayer has already reported.
      const today = await this.fiscalToday(organizationId, manager);
      // Past the market's window a credit note gives back the price only: the tax the invoice bore
      // stays declared (DO: 30 days, Reglamento 293-11 arts. 8 and 28; Código Tributario art. 338;
      // DGII Consultas 18-2024 and 5-2025). Its lines then carry no tax, and the e-CF's
      // `IndicadorNotaCredito` (from the two dates) is 1. Audit 2026-12-10.
      const refundsTax = creditNoteRefundsTax(creditCountry ?? null, toIsoDate(original.issueDate), today);
      const computed = computeDocument({
        countryCode: creditCountry,
        currencyCode: original.currencyCode,
        // A credit note re-prices lines of a document that was already accepted, so the rates it
        // carries are the ones in force on THE ORIGINAL's date (SP-03): crediting a March 2024
        // Ecuadorian invoice after the April change still credits 12 %, not 15 %.
        ...(await this.taxRatesOn(organizationId, creditCountry ?? null, toIsoDate(original.issueDate), manager)),
        lines: selections.map((s) => ({
          quantity: s.quantity,
          unitPrice: s.line.price,
          discountRate: s.line.discountRate,
          taxTreatment: refundsTax ? s.line.taxTreatment : TaxTreatment.EXEMPT,
          taxRate: refundsTax ? s.line.taxRate : 0,
          // The excise the original line bore, so the note credits it too. Omitting it credited
          // the tax and the base and left the customer charged the excise for goods they returned.
          // By code where the market computed it (N-03): each excise in proportion to the quantity
          // credited, keeping its place in or out of the consumption-tax base.
          ...(s.line.exciseDetails
            ? { exciseComponents: creditedExcises(s.line.exciseDetails, Number(s.line.quantity)) }
            : { exciseRate: proportion(s.line.exciseAmount, s.line.taxableBase || s.line.lineSubtotal) }),
          isService: s.line.isService,
        })),
        // The note inherits the invoice's document-level rates so the credit mirrors what was
        // actually charged, proportionally.
        documentDiscountRate: proportion(original.discountTotal, original.subtotal),
        serviceChargeRate: proportion(
          original.serviceCharge,
          original.subtotal - original.discountTotal,
        ),
        taxWithholdingRate: proportion(original.taxWithheld, original.tax),
        incomeTaxWithholdingRate: proportion(
          original.incomeTaxWithheld,
          original.subtotal - original.discountTotal,
        ),
      });

      if (
        toMinorUnits(computed.total, original.currencyCode) >
        toMinorUnits(original.creditableRemaining, original.currencyCode)
      ) {
        throw new BadRequestError('invoices.amount_credit_amount_exceeds_creditable_balance', {
          amount: computed.total,
          invoiceNumber: original.invoiceNumber,
          remaining: original.creditableRemaining,
        });
      }

      const creditNoteNumber = await this.documentSequencesService.getNextNumber(
        organizationId,
        DocumentType.CREDIT_NOTE,
        manager,
      );

      const noteLines = selections.map((s, index) => {
        const c = computed.lines[index];
        return manager.create(InvoiceLineItem, {
          productId: s.line.productId,
          sourceLineId: s.line.id,
          description: s.line.description,
          sortOrder: index,
          quantity: s.quantity,
          unitOfMeasure: s.line.unitOfMeasure,
          stockFactor: Number(s.line.stockFactor) || 1,
          price: s.line.price,
          discountRate: s.line.discountRate,
          discountAmount: c.discountAmount,
          lineSubtotal: c.subtotal,
          documentDiscountAmount: c.documentDiscountAmount,
          taxableBase: c.taxableBase,
          taxRate: c.taxRate,
          taxAmount: c.taxAmount,
          taxTreatment: c.taxTreatment,
          isService: c.isService,
          exciseAmount: c.exciseAmount,
          exciseDetails: s.line.exciseDetails ? { excises: c.excises, attributes: s.line.exciseDetails.attributes } : null,
          unitCost: s.line.unitCost,
          creditedQuantity: 0,
        });
      });

      const restock = dto.restockGoods !== false;
      const costOfSale = restock
        ? roundToCurrency(
            selections.reduce(
              (sum, s) => (s.line.productId && !s.line.isService ? sum + s.quantity * s.line.unitCost : sum),
              0,
            ),
            original.currencyCode,
          )
        : 0;

      const creditNote = manager.create(Invoice, {
        organizationId,
        invoiceNumber: creditNoteNumber,
        originalInvoiceId: original.id,
        // Why the note is issued, in the product's own terms. Derived from what is credited when
        // the caller states nothing: crediting the whole document annuls it; crediting part of it
        // says only that the amounts change, and the words the issuer wrote carry the rest.
        // A late note (the tax stays declared) does not annul the invoice: it gives the goods' price back.
        adjustmentReason: dto.adjustmentReason ?? (isFullCredit ? (refundsTax ? 'ANNULMENT' : 'GOODS_RETURN') : 'OTHER'),
        status: InvoiceStatus.DRAFT,
        type: InvoiceType.CREDIT_NOTE,
        // A note on a delivery free of charge corrects a delivery free of charge: it gives back
        // the tax the company bore, never money to a customer who paid none.
        consideration: original.consideration,
        // Issued where the invoice it corrects was issued.
        branchId: original.branchId,
        customerId: original.customerId,
        ...buyerSnapshotFrom(original),
        issueDate: today,
        dueDate: today,
        currencyCode: original.currencyCode,
        exchangeRate: original.exchangeRate,
        paymentMethod: original.paymentMethod,
        paymentMethodCode: original.paymentMethodCode ?? null,
        lineItems: noteLines,
        subtotal: computed.subtotal,
        discountTotal: computed.discountTotal,
        taxedTotal: computed.taxedTotal,
        exemptTotal: computed.exemptTotal,
        goodsTotal: computed.goodsTotal,
        servicesTotal: computed.servicesTotal,
        tax: computed.tax,
        excise: computed.excise,
        serviceCharge: computed.serviceCharge,
        taxWithheld: computed.taxWithheld,
        incomeTaxWithheld: computed.incomeTaxWithheld,
        total: computed.total,
        netReceivable: original.consideration === 'GRATUITOUS' ? 0 : computed.netReceivable,
        balance: 0,
        creditedTotal: 0,
        totalInBaseCurrency: convertToCurrency(computed.total, original.exchangeRate, baseCurrency),
        costOfSale,
        notes: dto.reason || `Nota de crédito de la factura ${original.invoiceNumber}`,
      });

      const savedNote = await manager.save(creditNote);
      if (restock) await this.holdGoods(savedNote, manager);
      const issuedNote = await this.issueWithin(savedNote, null, organizationId, manager);

      // Return the goods to stock, unless the credit is a price adjustment or the goods came back
      // unsellable.
      if (restock) {
        for (const selection of selections) {
          if (!selection.line.productId || selection.line.isService) continue;
          await this.goods.increaseStock(
            selection.line.productId,
            selection.quantity,
            manager,
            organizationId,
            {
              // Back into the warehouse of the branch that sold them.
              place: { branchId: original.branchId },
              type: 'SALE_RETURN',
              reference: issuedNote.fiscalNumber ?? issuedNote.invoiceNumber,
              sourceType: 'credit_note',
              sourceId: issuedNote.id,
              // In the unit the invoice sold them in (INV-14).
              stockFactor: Number(selection.line.stockFactor) || 1,
              // The lots the note names, else the very lots the invoice took (V4).
              lots: selection.lots,
              reverseOf: { sourceType: 'invoice', sourceId: original.id },
            },
          );
        }
      }

      // Record the credit against the original, so a second note cannot credit the same goods.
      for (const selection of selections) {
        selection.line.creditedQuantity = round6(
          selection.line.creditedQuantity + selection.quantity,
        );
        await manager.save(selection.line);
      }
      original.creditedTotal = roundToCurrency(
        original.creditedTotal + computed.total,
        original.currencyCode,
      );
      original.balance = roundToCurrency(
        Math.max(0, original.balance - issuedNote.netReceivable),
        original.currencyCode,
      );
      // A late note credits the price only: the invoice keeps the tax it bore and is not annulled,
      // and whatever the customer still owes of it stays on the balance.
      if (isFullCredit && refundsTax) {
        original.status = InvoiceStatus.VOID;
        original.voidedAt = new Date();
        original.voidReason = dto.reason ?? 'Anulada por nota de crédito total';
        // Reversed by the note, not annulled: a fiscal return still counts it as the sale it was.
        original.cancellationMode = CancellationMode.CREDIT_NOTE;
        original.balance = 0;
      } else if (original.balance <= 0.005) {
        original.status = InvoiceStatus.PAID;
        original.balance = 0;
      }
      await manager.save(original);
      if (original.status === InvoiceStatus.VOID) await publishInvoiceEvent(manager, 'invoice.voided', original);

      this.eventEmitter.emit('invoice.credit-note-created', {
        originalInvoice: original,
        creditNote: issuedNote,
      });
      return issuedNote;
    });

    this.triggerFiscalTransmission(created);
    return created;
  }

  // ── Debit notes and cancellation (audit 2026-11-07, FAC-INV-05) ───────────────

  /**
   * Add a charge to an issued invoice: interest for paying late, freight billed afterwards, a price
   * agreed higher. A document of its own — numbered, posted Dr receivable / Cr revenue and tax,
   * collected like an invoice — that names the invoice it modifies.
   *
   * Country-neutral by construction. The reason is the product's own (`DebitNoteReason`) and each
   * regime writes its authority's code for it; the market's adapter numbers it, or refuses it where
   * the product's builder for that authority does not issue debit notes yet — before any number is
   * drawn. Lines state their tax treatment: whether late-payment interest bears VAT is a question
   * each market answers differently, and the server does not answer it for the user.
   *
   * Tax is the rate in force on the date of the operation it taxes: the original's, for a price
   * increase — it changes the value of that operation — and the note's own for a new charge. The
   * buyer's withholding is resolved for the note itself, by its regimes, as for any document.
   * Both rules are the general ones; confirm each market's with a local accountant.
   */
  async createDebitNote(invoiceId: string, dto: DebitNoteBodyDto, organizationId: string, actorUserId: string | null = null): Promise<Invoice> {
    const created = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Invoice);
      await repo
        .createQueryBuilder('invoice')
        .where('invoice.id = :id', { id: invoiceId })
        .andWhere('invoice.organizationId = :organizationId', { organizationId })
        .setLock('pessimistic_write')
        .getOne();
      const original = await repo.findOne({ where: { id: invoiceId, organizationId }, relations: ['customer'] });
      if (!original) throw new NotFoundError('invoices.original_invoice_invoice_id_not_found', { invoiceId });
      if (original.type !== InvoiceType.INVOICE) throw new BadRequestError('invoices.only_invoice_can_be_debited');
      if (original.status === InvoiceStatus.DRAFT) throw new BadRequestError('invoices.draft_cannot_be_debited');
      if (original.status === InvoiceStatus.VOID) throw new ConflictError('invoices.invoice_has_already_voided_full');
      // A debit note adds a charge the customer owes, and nobody owes a delivery free of charge.
      // A value stated too low is corrected by crediting the delivery and issuing it again.
      if (original.consideration === 'GRATUITOUS') throw new BadRequestError('invoices.gratuitous.no_debit_note');
      await this.assertModifiable(original, organizationId, manager);

      const country = (await manager.getRepository(Organization).findOne({ where: { id: organizationId }, select: ['id', 'country'] }))?.country ?? null;
      const adapter = await this.fiscalAdapterFactory.getAdapter(organizationId, manager);
      if (!adapter.assignDebitNoteNumber) {
        throw new BadRequestError('invoices.debit_note_not_supported_in_market', { authority: fiscalAuthorityOf(country) });
      }

      const today = await this.fiscalToday(organizationId, manager);
      const taxDate = dto.reason === 'PRICE_INCREASE' ? toIsoDate(original.issueDate) : today;
      const standardRate = await standardSalesTaxRate(manager, organizationId);
      const lines = dto.lines.map((line) => ({
        description: line.description.trim(),
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxTreatment: line.taxTreatment,
        taxRate: line.taxTreatment === TaxTreatment.TAXED ? (line.taxRate ?? standardRate ?? 0) : 0,
        isService: line.isService,
      }));
      const customer = original.customer ?? (await this.customersService.findOne(original.customerId, organizationId, manager));
      const withholding = await this.withholdingResolver.resolve(
        manager,
        organizationId,
        customer,
        lines.some((line) => line.isService) ? 'SERVICES' : 'GOODS',
        { documentDate: today },
      );
      const computed = computeDocument({
        countryCode: country,
        currencyCode: original.currencyCode,
        ...(await this.taxRatesOn(organizationId, country, taxDate, manager)),
        lines: lines.map((line) => ({
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          taxTreatment: line.taxTreatment,
          taxRate: line.taxRate,
          isService: line.isService,
        })),
        taxWithholdingRate: withholding.taxWithholdingRate,
        incomeTaxWithholdingRate: withholding.incomeTaxWithholdingRate,
      });

      const baseCurrency = (await this.orgSettings.getForOrg(organizationId, manager))?.baseCurrency ?? original.currencyCode;
      const note = manager.create(Invoice, {
        organizationId,
        invoiceNumber: await this.documentSequencesService.getNextNumber(organizationId, DocumentType.DEBIT_NOTE, manager),
        originalInvoiceId: original.id,
        adjustmentReason: dto.reason,
        status: InvoiceStatus.DRAFT,
        type: InvoiceType.DEBIT_NOTE,
        branchId: original.branchId,
        customerId: original.customerId,
        ...buyerSnapshotFrom(original),
        issueDate: today,
        dueDate: today,
        currencyCode: original.currencyCode,
        exchangeRate: original.exchangeRate,
        paymentMethod: original.paymentMethod,
        paymentMethodCode: original.paymentMethodCode ?? null,
        lineItems: lines.map((line, index) => {
          const c = computed.lines[index];
          return manager.create(InvoiceLineItem, {
            productId: null,
            description: line.description,
            sortOrder: index,
            quantity: line.quantity,
            unitOfMeasure: line.isService ? 'SRV' : 'UND',
            price: line.unitPrice,
            discountRate: 0,
            discountAmount: c.discountAmount,
            lineSubtotal: c.subtotal,
            documentDiscountAmount: c.documentDiscountAmount,
            taxableBase: c.taxableBase,
            taxRate: c.taxRate,
            taxAmount: c.taxAmount,
            taxTreatment: c.taxTreatment,
            isService: c.isService,
            exciseAmount: c.exciseAmount,
            unitCost: 0,
            creditedQuantity: 0,
          });
        }),
        subtotal: computed.subtotal,
        discountTotal: computed.discountTotal,
        taxedTotal: computed.taxedTotal,
        exemptTotal: computed.exemptTotal,
        goodsTotal: computed.goodsTotal,
        servicesTotal: computed.servicesTotal,
        tax: computed.tax,
        excise: computed.excise,
        serviceCharge: computed.serviceCharge,
        taxWithheld: computed.taxWithheld,
        incomeTaxWithheld: computed.incomeTaxWithheld,
        withholdingRegimeCodes: withholding.regimeCodes,
        total: computed.total,
        netReceivable: computed.netReceivable,
        // Collected like an invoice: its own balance, owed by the customer.
        balance: computed.netReceivable,
        creditedTotal: 0,
        totalInBaseCurrency: convertToCurrency(computed.total, original.exchangeRate, baseCurrency),
        costOfSale: 0,
        notes: dto.description.trim(),
      });
      const saved = await manager.save(note);
      const issued = await this.issueWithin(saved, null, organizationId, manager);
      this.eventEmitter.emit('invoice.debit-note-created', { originalInvoice: original, debitNote: issued, actorUserId });
      return issued;
    });
    this.triggerFiscalTransmission(created);
    return created;
  }

  /**
   * How this invoice can be cancelled in its market (FAC-INV-05), for the screen to offer exactly
   * that: the route, the authority's reasons where it keeps a catalogue, and whether the invoice is
   * still untouched enough to be cancelled at all.
   */
  async cancellationOptions(invoiceId: string, organizationId: string): Promise<{
    route: CancellationRoute['kind'];
    authority: string;
    reasons: FiscalReason[];
    cancellable: boolean;
    blockedBy: string | null;
  }> {
    const manager = this.dataSource.manager;
    const invoice = await manager.getRepository(Invoice).findOne({ where: { id: invoiceId, organizationId } });
    if (!invoice) throw new NotFoundError('invoices.invoice_id_not_found', { id: invoiceId });
    const country = (await manager.getRepository(Organization).findOne({ where: { id: organizationId }, select: ['id', 'country'] }))?.country ?? null;
    const route = cancellationRouteFor(country, invoice);
    const today = await this.fiscalToday(organizationId, manager);
    const blockedBy = await this.cancellationBlocker(invoice, route, organizationId, manager);
    return {
      route: route.kind,
      authority: fiscalAuthorityOf(country),
      reasons: route.kind === 'REPORT' ? await fiscalReasonsOn(manager, country, route.reasonCatalogue, today) : [],
      cancellable: blockedBy === null,
      blockedBy,
    };
  }

  /**
   * Cancel an issued invoice without a credit note, the way its market allows (FAC-INV-05).
   *
   * A commercial document the authority never saw is voided; a Dominican pre-printed comprobante is
   * annulled with one of the DGII's reasons and declared in the 608; where the authority only
   * accepts a credit note — or registers cancellations itself, which no regime of the product does
   * yet — the request is refused, saying which way the document can go back. Only an invoice
   * nothing has touched: not collected in any part, not credited, not modified by a note. Its entries
   * are mirrored on the day it is cancelled and its goods return to stock, in one transaction.
   */
  async cancel(invoiceId: string, dto: CancelInvoiceBodyDto, organizationId: string, actorUserId: string | null = null): Promise<Invoice> {
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Invoice);
      await repo
        .createQueryBuilder('invoice')
        .where('invoice.id = :id', { id: invoiceId })
        .andWhere('invoice.organizationId = :organizationId', { organizationId })
        .setLock('pessimistic_write')
        .getOne();
      const invoice = await repo.findOne({ where: { id: invoiceId, organizationId }, relations: ['lineItems'] });
      if (!invoice) throw new NotFoundError('invoices.invoice_id_not_found', { id: invoiceId });
      const country = (await manager.getRepository(Organization).findOne({ where: { id: organizationId }, select: ['id', 'country'] }))?.country ?? null;
      const route = cancellationRouteFor(country, invoice);
      const blockedBy = await this.cancellationBlocker(invoice, route, organizationId, manager);
      if (blockedBy) {
        throw new ConflictError(blockedBy, { authority: fiscalAuthorityOf(country), status: invoice.status });
      }

      const today = await this.fiscalToday(organizationId, manager);
      const code = dto.reasonCode?.trim().toUpperCase() || null;
      if (route.kind === 'REPORT') {
        // The return that declares the annulment codes its reason from the authority's catalogue.
        const reasons = await fiscalReasonsOn(manager, country, route.reasonCatalogue, today);
        if (!code) throw new BadRequestError('invoices.cancellation_reason_code_required');
        if (!reasons.some((reason) => reason.code === code)) {
          throw new BadRequestError('invoices.cancellation_reason_code_not_in_catalogue', { code, authority: fiscalAuthorityOf(country) });
        }
      } else if (code) {
        throw new BadRequestError('invoices.cancellation_reason_code_not_applicable');
      }

      await this.holdGoods(invoice, manager);
      const entries = await this.posting.postCancellation(invoice, today, manager);
      await this.returnGoods(invoice, 'invoice_cancellation', manager);

      invoice.status = InvoiceStatus.VOID;
      invoice.voidedAt = new Date();
      invoice.voidReason = dto.reason.trim();
      invoice.cancellationMode = route.kind === 'REPORT' ? CancellationMode.REPORTED : CancellationMode.VOID;
      invoice.cancellationReasonCode = code;
      invoice.cancellationJournalEntryId = entries.revenueEntryId;
      invoice.cancellationCostJournalEntryId = entries.costEntryId;
      invoice.balance = 0;
      const saved = await manager.save(invoice);
      await publishInvoiceEvent(manager, 'invoice.voided', saved);
      this.eventEmitter.emit('invoice.cancelled', { invoice: saved, actorUserId });
      this.logger.log(`Factura ${saved.invoiceNumber}${saved.fiscalNumber ? ` / ${saved.fiscalNumber}` : ''} anulada (${route.kind}).`);
      return saved;
    });
  }

  /**
   * Why this invoice cannot be cancelled without a credit note, as a message key; null when it can.
   * The market's rule first, then the document's own state.
   */
  private async cancellationBlocker(invoice: Invoice, route: CancellationRoute, organizationId: string, manager: EntityManager): Promise<string | null> {
    if (invoice.type !== InvoiceType.INVOICE) return 'invoices.only_invoice_can_be_cancelled';
    if (invoice.status === InvoiceStatus.VOID) return 'invoices.invoice_has_already_voided_full';
    // The authority rejected it or never received it (QA-05): it holds nothing a credit note could
    // cite, and the document is annulled — withdrawn, where never received — from its own card,
    // not by a note. Saying «only a credit note» here was false for exactly these documents. The
    // document's own submission: one issued on paper stays valid whatever became of its replacement.
    const submission = await manager.findOne(FiscalSubmission, {
      where: { invoiceId: invoice.id, organizationId, replacesFiscalNumber: IsNull() },
    });
    const unreceived = submission ? await unreceivedCauseOf(manager, submission) : null;
    if (unreceived === UnreceivedCause.REJECTED) return 'invoices.cancellation_rejected_use_annulment';
    if (unreceived === UnreceivedCause.NEVER_DELIVERED) return 'invoices.cancellation_unreceived_use_withdrawal';
    if (route.kind === 'CREDIT_NOTE_ONLY') return 'invoices.cancellation_credit_note_only';
    if (route.kind === 'AUTHORITY_EVENT') return 'invoices.cancellation_authority_event_not_available';
    if (invoice.status !== InvoiceStatus.PENDING) return 'invoices.cancellation_only_untouched';
    // A document already handed to an authority's regime is that authority's to cancel, whatever
    // the route says (an electronic type is already CREDIT_NOTE_ONLY or AUTHORITY_EVENT above,
    // from the market's catalogue; this guards a document whose type was not recorded).
    const [submitted] = await manager.query(`SELECT 1 FROM "fiscal_submissions" WHERE "invoice_id" = $1 LIMIT 1`, [invoice.id]);
    if (submitted) return 'invoices.cancellation_credit_note_only';
    const [touched] = await manager.query(
      `SELECT
         (SELECT count(*)::int FROM "customer_payment_lines" l JOIN "customer_payments" p ON p."id" = l."payment_id"
           WHERE l."invoice_id" = $1 AND p."status" <> 'VOID') AS collections,
         (SELECT count(*)::int FROM "invoices" n
           WHERE n."original_invoice_id" = $1 AND n."organization_id" = $2 AND n."status" <> 'Void') AS notes`,
      [invoice.id, organizationId],
    );
    if (touched.collections > 0 || Number(invoice.creditedTotal) > 0 || touched.notes > 0) return 'invoices.cancellation_only_untouched';
    return null;
  }

  /** Which lines and quantities the note credits, validated against what is still creditable. */
  private resolveCreditSelections(
    original: Invoice,
    dto: CreateCreditNoteDto,
  ): CreditSelection[] {
    const lines = original.lineItems ?? [];
    if (lines.length === 0) {
      throw new BadRequestError('invoices.original_invoice_has_no_lines_credit');
    }

    if (!dto.items || dto.items.length === 0) {
      const selections = lines
        .map((line) => ({ line, quantity: round6(line.quantity - line.creditedQuantity) }))
        .filter((s) => s.quantity > 0);
      if (selections.length === 0) {
        throw new ConflictError('invoices.invoice_has_already_credited_full');
      }
      return selections;
    }

    const byId = new Map(lines.map((line) => [line.id, line]));
    const selections: CreditSelection[] = [];
    const seen = new Set<string>();

    for (const item of dto.items) {
      if (seen.has(item.lineId)) {
        throw new BadRequestError('invoices.line_line_id_appears_twice_request', { lineId: item.lineId });
      }
      seen.add(item.lineId);

      const line = byId.get(item.lineId);
      if (!line) {
        throw new BadRequestError('invoices.line_line_id_does_not_belong', { lineId: item.lineId, invoiceNumber: original.invoiceNumber });
      }
      const available = round6(line.quantity - line.creditedQuantity);
      if (item.quantity > available + 1e-6) {
        throw new BadRequestError('invoices.credit_exceeds_remaining', {
          quantity: item.quantity,
          description: line.description,
          available,
          invoiced: line.quantity,
        });
      }
      selections.push({ line, quantity: item.quantity, lots: normaliseDocumentLots(item.lots) });
    }
    return selections;
  }

  /** True when the note exhausts every remaining quantity on the invoice. */
  private isFullCredit(original: Invoice, selections: CreditSelection[]): boolean {
    const requested = new Map(selections.map((s) => [s.line.id, s.quantity]));
    return (original.lineItems ?? []).every((line) => {
      const remaining = round6(line.quantity - line.creditedQuantity);
      return remaining <= 1e-6 || Math.abs((requested.get(line.id) ?? 0) - remaining) <= 1e-6;
    });
  }

  /**
   * What a document says it is to the authority (`fiscalAttributes`), as it will stay: what was
   * stated for it, else what the document it modifies declared, else the company's own answer
   * (audit 2026-12-13, F-06). A required answer none of them gives refuses the issue — the
   * authority's code is never invented — and names the fields the company has to answer.
   */
  private async issuedFiscalAttributes(invoice: Invoice, organizationId: string, manager: EntityManager): Promise<Record<string, string>> {
    const original = invoice.originalInvoiceId
      ? await manager.getRepository(Invoice).findOne({
          where: { id: invoice.originalInvoiceId, organizationId },
          select: ['id', 'fiscalAttributes'],
        })
      : null;
    return issuedDocumentFiscalAttributes(manager, organizationId, {
      stated: invoice.fiscalAttributes,
      inherited: original?.fiscalAttributes,
    });
  }

  /**
   * What a draft STATES of its fiscal attributes, checked against its market's catalogue and kept
   * to the keys the market asks of a document; nothing arbitrary reaches the column.
   */
  private statedFiscalAttributes(countryCode: string | null, values: Record<string, unknown> | undefined): Record<string, string> {
    const stated = values ?? {};
    const errors = validateDocumentFiscalAttributes(countryCode, stated);
    if (errors.length > 0) {
      throw new BadRequestError('invoices.document_fiscal_attributes_refused', {
        authority: fiscalAuthorityOf(countryCode),
        fields: errors.map((error) => error.label).join(', '),
      });
    }
    const kept: Record<string, string> = {};
    for (const [key, raw] of Object.entries(stated)) {
      if (typeof raw === 'string' && raw.trim()) kept[key] = raw.trim();
    }
    return kept;
  }

  private async requireOriginal(
    invoice: Invoice,
    organizationId: string,
    manager: EntityManager,
  ): Promise<Invoice> {
    if (!invoice.originalInvoiceId) {
      throw new BadRequestError('invoices.credit_note_must_reference_invoice_modifies');
    }
    const original = await manager
      .getRepository(Invoice)
      .findOne({ where: { id: invoice.originalInvoiceId, organizationId } });
    if (!original) {
      throw new NotFoundError('invoices.invoice_referenced_credit_note_does_not');
    }
    return original;
  }

  // ── Queries ────────────────────────────────────────────────────────────────

  /**
   * Paginated listing.
   *
   * The previous `findAll` returned every invoice of the tenant with its customer relation, over a
   * table whose only index was its primary key. On any real dataset that is a sequential scan of
   * every tenant's invoices per request; the client then downloaded the whole list a second time
   * just to compute "previous / next".
   */
  async findAll(organizationId: string, query: InvoiceListQuery = {}): Promise<PaginatedInvoices> {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));

    const qb = this.invoicesRepository
      .createQueryBuilder('invoice')
      .leftJoinAndSelect('invoice.customer', 'customer')
      .where('invoice.organizationId = :organizationId', { organizationId });

    if (query.status) qb.andWhere('invoice.status = :status', { status: query.status });
    if (query.customerId) qb.andWhere('invoice.customerId = :customerId', { customerId: query.customerId });
    if (query.excludeDrafts) qb.andWhere('invoice.status <> :draft', { draft: InvoiceStatus.DRAFT });
    if (query.actorUserId || query.branchId) {
      const scope = await loadBranchScope(this.dataSource.manager, organizationId, query.actorUserId ?? null);
      applyBranchScope(qb, 'invoice', scope, query.branchId);
    }
    if (query.fiscalValidity) {
      // The same definition the document's own card reads (`unreceivedCauseSql`), asked per row of
      // the page through the unique index on the submission's invoice.
      const unreceived = `EXISTS (SELECT 1 FROM "fiscal_submissions" fs
          WHERE fs."invoice_id" = "invoice"."id" AND fs."organization_id" = "invoice"."organization_id"
            AND fs."replaces_fiscal_number" IS NULL AND (${unreceivedCauseSql('fs')}) IS NOT NULL)`;
      if (query.fiscalValidity === InvoiceFiscalValidity.NONE) {
        qb.andWhere(unreceived).andWhere('invoice.status NOT IN (:...standless)', { standless: STATUSES_WITHOUT_STANDING });
      } else {
        qb.andWhere(`(NOT ${unreceived} OR invoice.status IN (:...standless))`, { standless: STATUSES_WITHOUT_STANDING });
      }
    }
    if (query.from) qb.andWhere('invoice.issueDate >= :from', { from: query.from });
    if (query.to) qb.andWhere('invoice.issueDate <= :to', { to: query.to });
    // `likeTerm` escapes `%` and `_`: a search for "50%" is a search for those characters.
    const search = likeTerm(query.search);
    if (search) {
      qb.andWhere(
        '(invoice.invoiceNumber ILIKE :search OR invoice.fiscalNumber ILIKE :search OR invoice.customerName ILIKE :search)',
        { search },
      );
    }

    // The chosen column first, then the default order as the tie-break, so equal values (the
    // same customer, the same date) keep a stable order from page to page.
    const sortColumn = query.sort ? INVOICE_LIST_SORT[query.sort] : undefined;
    if (sortColumn) {
      qb.orderBy(sortColumn, query.direction?.toLowerCase() === 'desc' ? 'DESC' : 'ASC', 'NULLS LAST')
        .addOrderBy('invoice.issueDate', 'DESC');
    } else {
      qb.orderBy('invoice.issueDate', 'DESC');
    }
    const [items, total] = await qb
      .addOrderBy('invoice.createdAt', 'DESC')
      .addOrderBy('invoice.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const causes = await this.fiscalCausesOf(organizationId, items);
    const listed = items.map((invoice) => Object.assign(invoice, { fiscalCause: causes.get(invoice.id) ?? null }));
    return { items: listed, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
  }

  /**
   * Why the authority holds no valid document for each invoice of a page that it does not (QA-20):
   * the register showed a rejected e-CF as «Por cobrar», as if it were a sale on the books like any
   * other. One query for the page, and none where no invoice of it carries a fiscal number.
   *
   * The invoice's own submission, here and in the filter: an invoice issued on paper during a
   * contingency is valid while — and whatever — the authority decides of the e-CF that replaces it.
   */
  private async fiscalCausesOf(organizationId: string, invoices: Invoice[]): Promise<Map<string, UnreceivedCause>> {
    const numbered = invoices.filter((invoice) => invoice.fiscalNumber).map((invoice) => invoice.id);
    const causes = new Map<string, UnreceivedCause>();
    if (!numbered.length) return causes;
    const rows: Array<{ invoice_id: string; cause: UnreceivedCause | null }> = await this.dataSource.query(
      `SELECT fs."invoice_id", ${unreceivedCauseSql('fs')} AS cause
         FROM "fiscal_submissions" fs
        WHERE fs."organization_id" = $1 AND fs."invoice_id" = ANY($2::uuid[]) AND fs."replaces_fiscal_number" IS NULL`,
      [organizationId, numbered],
    );
    for (const row of rows) if (row.cause) causes.set(row.invoice_id, row.cause);
    return causes;
  }

  async findOne(id: string, organizationId: string, actorUserId?: string): Promise<Invoice> {
    const invoice = await this.invoicesRepository.findOne({
      where: { id, organizationId },
      relations: ['lineItems', 'lineItems.product', 'customer', 'branch'],
    });
    if (!invoice) {
      throw new NotFoundError('invoices.invoice_id_not_found', { id });
    }
    if (actorUserId) {
      assertDocumentInScope(await loadBranchScope(this.dataSource.manager, organizationId, actorUserId), invoice.branchId);
    }
    invoice.lineItems?.sort((a, b) => a.sortOrder - b.sortOrder);
    return invoice;
  }

  /**
   * The document as its page shows it: with whether its type is electronic in the company's market,
   * which decides what its number is called there — «NCF» on a Dominican B02, «e-NCF» on an E32. The
   * page called both «e-NCF» (V-14). Decided from the market's catalogue, not from the number's letter.
   */
  async findForPage(id: string, organizationId: string, actorUserId: string): Promise<Invoice & { electronic: boolean }> {
    const invoice = await this.findOne(id, organizationId, actorUserId);
    const organization = await this.dataSource.getRepository(Organization).findOne({ where: { id: organizationId }, select: ['id', 'country'] });
    return Object.assign(invoice, {
      electronic: isElectronicDocumentType(organization?.country, invoice.fiscalDocumentType, invoice.fiscalNumber),
    });
  }

  /**
   * Everything the printed representation needs: the document, the issuer, and the e-CF submission
   * that carries the security code and QR the norm requires on the page.
   */
  /** How the company appears on the invoices it e-mails: sender name, reply address, copy. */
  async senderIdentity(organizationId: string) {
    return this.orgSettings.mailIdentity(organizationId);
  }

  async renderContext(
    invoiceId: string,
    organizationId: string,
  ): Promise<{ invoice: Invoice; context: InvoiceRenderContext }> {
    const invoice = await this.findOne(invoiceId, organizationId);
    const organization = await this.dataSource.getRepository(Organization).findOne({
      where: { id: organizationId },
    });
    if (!organization) throw new NotFoundError('invoices.organization_not_found');

    const submission = await this.dataSource.getRepository(FiscalSubmission).findOne({
      where: { invoiceId: invoice.id, organizationId },
    });

    // The issuer's house style for the numbers and dates it sends (`regional_format`).
    const regionalFormat = (await this.orgSettings.getForOrg(organizationId))?.regionalFormat ?? null;

    return { invoice, context: { invoice, organization, submission, regionalFormat, modifies: await this.printedReferenceOf(invoice, organization) } };
  }

  /**
   * What a note prints of the document it modifies (audit 2026-12-13, A-01): its fiscal number, its
   * date and the reason, with the market's code for it. Read from the original itself, never from
   * what the note's XML said, so a note printed before it was sealed says the same.
   */
  private async printedReferenceOf(invoice: Invoice, organization: Organization): Promise<PrintedReference | null> {
    if (invoice.type === InvoiceType.INVOICE || !invoice.originalInvoiceId) return null;
    const original = await this.dataSource.getRepository(Invoice).findOne({
      where: { id: invoice.originalInvoiceId, organizationId: invoice.organizationId },
      select: ['id', 'fiscalNumber', 'invoiceNumber', 'issueDate'],
    });
    if (!original) return null;
    const reason = invoice.adjustmentReason ?? null;
    return {
      fiscalNumber: original.fiscalNumber ?? null,
      documentNumber: original.invoiceNumber,
      issueDate: String(original.issueDate).split('T')[0],
      reason,
      reasonText: invoice.notes?.trim() || null,
      reasonCode: reason
        ? adjustmentCodeFor(organization.country ?? '', reason, invoice.type === InvoiceType.DEBIT_NOTE ? 'DEBIT_NOTE' : 'CREDIT_NOTE')
        : null,
    };
  }

  /**
   * What this company can issue today, type by type — the one answer the form, the issue preview
   * and the issue itself all use.
   *
   * A type is `available` when the company can draw a number for it today (`FiscalAdapter.liveTypes`:
   * a live authorised range, or no range at all in a market whose numbers are not drawn from one)
   * and `issuable` when, besides, nothing else stands in the way: an electronic type, in a market
   * whose regime signs with the company's certificate, also needs that certificate. Traditional
   * documents (the Dominican serie B, or any market's printed types) need none: they are numbered
   * and printed, and nothing is transmitted when they are issued.
   *
   * It used to be one yes/no for the whole company, computed from every type the MARKET defines:
   * a Dominican company with only B ranges and no certificate was told it could not invoice.
   */
  async issuableTypes(
    organizationId: string,
    countryCode: string | null,
    today: string,
    manager: EntityManager = this.dataSource.manager,
    branchId: string | null = null,
  ): Promise<IssuableTypes> {
    const settings = await this.orgSettings.getForOrg(organizationId);
    const mode: FiscalEmissionMode = settings?.fiscalEmissionMode ?? 'BOTH';
    const adapter = this.fiscalAdapterFactory.forCountry(countryCode);
    const certificateRequired = certificatePolicyFor(countryCode) !== null;

    // Every type says whether it is electronic, from the market's catalogue when the adapter
    // does not: the same rule in every country.
    const all = adapter.availableSalesTypes().map((option) => ({
      ...option,
      electronic: option.electronic ?? this.isElectronicType(countryCode, option.code),
    }));
    // The mode only narrows a market that has both kinds; in one that has only electronic types
    // (or only traditional ones) there is nothing to choose, and the mode cannot empty the list.
    const bothKinds = all.some((option) => option.electronic) && all.some((option) => !option.electronic);
    // A pre-printed type of a company that issues electronically: only while a contingency it
    // declared covers the branch, and within its term (Decreto 587-24, arts. 40.2 and 42). Under
    // one, a company that chose to issue electronically only is offered the pre-printed types too:
    // they are what the law has it issue until the contingency ends.
    const paper = all.some((option) => !option.electronic)
      ? await this.contingencies.paperIssuing(organizationId, branchId, undefined, manager)
      : { declarationRequired: false, covered: true };
    const underContingency = paper.declarationRequired && paper.covered;
    const offered = all.filter(
      (option) =>
        !bothKinds ||
        mode === 'BOTH' ||
        (mode === 'ELECTRONIC') === option.electronic ||
        (underContingency && !option.electronic),
    );
    if (!offered.length) {
      return { mode, options: [], certificateReady: true, automaticKind: null, bothKinds, certificateRequired };
    }

    const live = await adapter.liveTypes({
      organizationId,
      codes: offered.map((option) => option.code),
      today,
      manager,
    });

    const needsCertificate = (option: { electronic: boolean }) => certificateRequired && option.electronic;
    const certificateReady = offered.some(needsCertificate)
      ? await this.signing.isReadyToSign(organizationId, manager)
      : true;
    // An electronic type also needs a channel to its authority (FAC-EINV-01/04). What that channel
    // is belongs to the regime: an endpoint and a credential the tenant saves for most of them, the
    // taxpayer's own certificate for the DGII, which publishes its endpoints itself.
    const needsTransmission = (option: { electronic: boolean }) =>
      needsCertificate(option) && this.fiscalSubmissions.handles(countryCode);
    const transmissionReady = offered.some(needsTransmission)
      ? await this.fiscalSubmissions.canTransmit(organizationId, countryCode as string, manager)
      : true;

    const options: IssuableTypeOption[] = offered.map((option) => {
      const available = live.has(option.code);
      const signable = !needsCertificate(option) || certificateReady;
      const transmittable = !needsTransmission(option) || transmissionReady;
      const declared = option.electronic || !paper.declarationRequired || paper.covered;
      return {
        ...option,
        available,
        issuable: available && signable && transmittable && declared,
        blockedBy: !available
          ? 'invoices.type_blocked.no_range'
          : !signable
            ? 'invoices.type_blocked.no_certificate'
            : !transmittable
              ? 'invoices.type_blocked.no_transmission'
              : !declared
                ? 'invoices.type_blocked.no_contingency'
                : null,
      };
    });

    // The kind an invoice with no type chosen is issued as: the first the mode allows in which the
    // company can issue one of the types the adapter picks by itself. Electronic first, because it
    // is where the law is going; traditional when that is all the company can issue today.
    let automaticKind: EmissionKind | null = null;
    if (bothKinds) {
      // Under a declared contingency the company cannot issue electronically — that is what it
      // declared — so the pre-printed kind comes first until it ends, whatever its mode.
      const candidates: EmissionKind[] =
        underContingency
          ? ['TRADITIONAL', 'ELECTRONIC']
          : mode === 'ELECTRONIC'
            ? ['ELECTRONIC']
            : mode === 'TRADITIONAL'
              ? ['TRADITIONAL']
              : ['ELECTRONIC', 'TRADITIONAL'];
      const automatic = (kind: EmissionKind, option: IssuableTypeOption) =>
        option.electronic === (kind === 'ELECTRONIC') &&
        (adapter.automaticTypes?.(kind) ?? [option.code]).includes(option.code);
      automaticKind =
        candidates.find((kind) => options.some((option) => option.issuable && automatic(kind, option))) ??
        candidates[0];
    }

    return { mode, options, certificateReady, automaticKind, bothKinds, certificateRequired };
  }

  /**
   * Whether a document type of this market is signed and transmitted, from the market's catalogue.
   *
   * Codes are compared as the authority writes them and without leading zeros, because an adapter
   * may offer AFIP's `01` where the catalogue lists `1`. A code the catalogue does not list is
   * electronic exactly when the market has a regime that signs.
   */
  /**
   * Whether a draft will be issued as an electronic fiscal document: the type the user chose, or
   * the kind the company issues automatically today. Some withholding waivers depend on it (the
   * Dominican State's 5 %, Ley 32-23 art. 34).
   */
  private async willIssueElectronically(
    organizationId: string,
    countryCode: string | null,
    requestedType: string | null,
    manager: EntityManager,
    branchId: string | null,
  ): Promise<boolean> {
    if (requestedType) return this.isElectronicType(countryCode, requestedType.toUpperCase());
    const issuable = await this.issuableTypes(
      organizationId,
      countryCode,
      await this.fiscalToday(organizationId, manager),
      manager,
      branchId,
    );
    return issuable.automaticKind === 'ELECTRONIC';
  }

  /**
   * The withholding a draft carries was resolved assuming it would be electronic (or not). If the
   * number actually drawn is of the other kind — a contingency was declared or ended between the
   * draft and its issue — and that changes which regimes apply, the draft is refused rather than
   * issued with a withholding the law does not provide for. Saving the draft again resolves it with
   * the kind now in force. A rate the tenant overrode with a reason is theirs and is left alone.
   */
  private async assertWithholdingMatchesEmission(
    invoice: Invoice,
    organizationId: string,
    countryCode: string | null,
    documentType: string | null,
    manager: EntityManager,
  ): Promise<void> {
    if (invoice.withholdingOverrideReason) return;
    const customer = invoice.customer ?? (await this.customersService.findOne(invoice.customerId, organizationId, manager));
    const actual = await this.withholdingResolver.resolve(
      manager,
      organizationId,
      customer,
      (invoice.servicesTotal ?? 0) > 0 ? 'SERVICES' : 'GOODS',
      {
        documentDate: toIsoDate(invoice.issueDate),
        electronicDocument: this.isElectronicType(countryCode, documentType),
      },
    );
    const recorded = [...(invoice.withholdingRegimeCodes ?? [])].sort().join(',');
    if ([...actual.regimeCodes].sort().join(',') !== recorded) {
      throw new BadRequestError('invoices.withholding_changed_with_emission_kind', { type: documentType });
    }
  }

  private isElectronicType(countryCode: string | null, code: string | null | undefined): boolean {
    if (!code) return false;
    const wanted = code.toUpperCase();
    const bare = wanted.replace(/^0+(?=\d)/, '');
    const spec = fiscalDocumentTypesFor(countryCode ?? '').find(
      (entry) => entry.code === wanted || entry.code.replace(/^0+(?=\d)/, '') === bare,
    );
    return spec ? spec.isElectronic : certificatePolicyFor(countryCode) !== null;
  }

  /** The document must be signed with the company's certificate before it may be issued. */
  private needsSignature(countryCode: string | null, documentType: string | null | undefined): boolean {
    return Boolean(documentType) && certificatePolicyFor(countryCode) !== null && this.isElectronicType(countryCode, documentType);
  }

  /**
   * Everything the invoicing screen needs before it can present a sensible form: whether the tenant
   * can issue at all, in which currency, and which fiscal document types its market offers.
   *
   * The client used to hardcode `USD` as the default currency and `0.18` as the tax rate on every
   * line, for every market — so a Mexican tenant saw an 18 % rate where the IVA is 16 %, and a
   * Dominican one invoiced in dollars by default. A client cannot know these; the server does.
   */
  async invoicingContext(organizationId: string): Promise<InvoicingContext> {
    const [missing, organization, settings] = await Promise.all([
      this.bookkeeping.invoicingGaps(organizationId, this.dataSource.manager),
      this.dataSource.getRepository(Organization).findOne({
        where: { id: organizationId },
        select: ['id', 'country', 'taxId', 'fiscalProfile'],
      }),
      this.orgSettings.getForOrg(organizationId),
    ]);

    const countryCode = organization?.country ?? null;
    // What each document will declare when it states nothing: the company's answer, where it is
    // one the authority publishes. A required one the company has not given blocks issuing, and
    // the screen says so before the person tries (the server refuses it at issue as well).
    const { attributes: companyAnswers, missing: unansweredDocumentFields } = resolveDocumentFiscalAttributes(countryCode, {
      taxpayer: organization?.fiscalProfile ?? null,
    });
    const language = currentLanguage();
    const documentFiscalFields = documentFiscalFieldsFor(countryCode).map((field) => ({
      ...localizedFiscalField(field, (key) => this.i18n.translate(key, language)),
      companyAnswer: companyAnswers[field.key] ?? null,
    }));
    const market = marketFor(countryCode);
    // The rates a new document may carry are the ones in force today in the tenant's time zone.
    const ratesToday = await this.taxRatesOn(organizationId, countryCode, await this.fiscalToday(organizationId), this.dataSource.manager);
    const tenantRates = [...new Set(ratesToday.tenantTaxRates)].sort(
      (a, b) => b - a,
    );
    const jurisdictions =
      market.taxes.model === 'BY_JURISDICTION'
        ? await this.registeredJurisdictions(organizationId)
        : [];

    /**
     * A market that numbers its documents needs a live range before one can be issued.
     *
     * This was not asked, so the contract said `ready: true, missing: []` for a tenant that could
     * not issue anything: the POST then failed with `compliance.no_active_ncf_sequence_type_type`
     * and the screen, having been told it was ready, had nothing better to show than "The document
     * could not be saved." A readiness answer that omits the one thing actually missing is worse
     * than no readiness answer, because the screen trusts it.
     *
     * Only for markets whose adapter numbers sales documents — the generic adapter offers no sales
     * types, and a tenant there is not waiting on a range that does not exist.
     */
    const gaps = [...missing];
    const today = await this.fiscalToday(organizationId);
    const issuable = await this.issuableTypes(organizationId, countryCode, today);
    if (issuable.options.length > 0 && !issuable.options.some((option) => option.issuable)) {
      // Nothing can be issued. Say what is missing for the kind the company issues — a range, or
      // the certificate that signs the electronic ones it holds a range for.
      if (!issuable.options.some((option) => option.available)) {
        gaps.push(
          issuable.mode === 'ELECTRONIC'
            ? 'invoices.gaps.fiscal_sequence_electronic'
            : issuable.mode === 'TRADITIONAL'
              ? 'invoices.gaps.fiscal_sequence_traditional'
              : 'invoices.gaps.fiscal_sequence',
        );
      } else if (!issuable.certificateReady) {
        gaps.push('invoices.gaps.signing_certificate');
      }
    }

    // A comprobante names its issuer: without the company's own tax id the document carries an
    // empty «RNC:» and the 607 an empty header, which the authority rejects (QA R3-A11). Nothing is
    // issuable until it is recorded.
    if (issuable.options.length > 0 && !organization?.taxId?.trim()) {
      gaps.push('invoices.gaps.issuer_tax_id');
      for (const option of issuable.options) option.issuable = false;
    }
    if (issuable.options.length > 0 && unansweredDocumentFields.length > 0) {
      gaps.push('invoices.gaps.document_fiscal_attributes');
    }
    const gratuitousOffer = gratuitousTransferOf(countryCode);

    return {
      ready: gaps.length === 0,
      missing: gaps,
      countryCode,
      // Null until the company's settings exist, which `missing` then lists as a gap: the screen
      // offers no currency rather than one the company does not keep its books in.
      baseCurrency: settings?.baseCurrency ?? null,
      gratuitousTransfer: gratuitousOffer
        ? {
            documentTypes: gratuitousOffer.documentTypes.filter((type) => issuable.options.some((option) => option.code === type)),
            accountConfigured: Boolean(settings?.defaultGiveawayExpenseAccountId),
          }
        : null,
      /**
       * The rates the line selector offers, as fractions, highest first: the standard rate leads.
       *
       * The tenant's own tax catalogue when it has one — the rates it configured, including a
       * reduced rate it added — and the market's scheme only for a tenant whose catalogue is empty.
       * It used to be the scheme alone, so a rate the tenant configured never reached the form.
       */
      taxRates: tenantRates.length > 0 ? tenantRates : [...(ratesToday.statutoryTaxRates ?? [])],
      fixedTaxes: (
        await this.dataSource.manager.getRepository(Tax).find({
          where: { organizationId, type: TaxType.FIXED },
          order: { name: 'ASC' },
        })
      )
        .filter((tax) => (!tax.effectiveFrom || tax.effectiveFrom <= today) && (!tax.effectiveTo || tax.effectiveTo >= today))
        .map((tax) => ({ id: tax.id, name: tax.name, nameTranslations: tax.nameTranslations, amount: Number(tax.rate) })),
      debitNotes: typeof this.fiscalAdapterFactory.forCountry(countryCode).assignDebitNoteNumber === 'function',
      taxRequiresConfiguration: market.taxes.scheme.configurationRequired,
      taxModel: market.taxes.model,
      registeredJurisdictions: jurisdictions,
      untaxedWithoutRegistration: market.taxes.scheme.noRegistrationMeansNoTax === true,
      fiscalDocumentTypes: issuable.options,
      documentFiscalFields,
      emissionMode: issuable.mode,
      automaticKind: issuable.automaticKind,
      emissionModeApplies: issuable.bothKinds,
      appliesReturnDispensations: settings?.returnDispensations !== 'IGNORE',
      certificateRequired: issuable.certificateRequired,
      fiscalAuthority: knownMarket(countryCode)?.profile.fiscalAuthority ?? null,
      taxIdLabel: fiscalIdentifierLabel(countryCode ?? ''),
      /** The legal service charge the market applies, as a fraction. Zero where none applies. */
      serviceChargeRate: market.taxes.serviceChargeRate,
      /**
       * The tenant's default credit period, so a new invoice opens with a due date that means
       * something. It used to open due on the day it was issued, whatever the tenant sells on.
       */
      defaultPaymentTermDays: settings?.defaultPaymentTermDays ?? 0,
      today,
    };
  }

  /**
   * The combined rate the company collects per registered state, today: the state row plus the
   * county, city and district rows under it. What the invoice form names when it says where sales
   * tax will be charged.
   */
  private async registeredJurisdictions(
    organizationId: string,
  ): Promise<Array<{ stateCode: string; rate: number }>> {
    const rows: Array<{ state_code: string; rate: string }> = await this.dataSource.query(
      `SELECT "state_code", SUM("rate") AS rate
         FROM "tax_jurisdictions"
        WHERE "organization_id" = $1 AND "is_registered"
          AND "effective_from" <= CURRENT_DATE
          AND ("effective_to" IS NULL OR "effective_to" >= CURRENT_DATE)
        GROUP BY "state_code"
        ORDER BY "state_code"`,
      [organizationId],
    );
    return rows.map((row) => ({ stateCode: row.state_code, rate: Number(row.rate) }));
  }

  /**
   * Today's date as the TENANT's tax authority reads it, `YYYY-MM-DD`.
   *
   * Not `new Date().toISOString()`. The server runs in UTC and every market this product sells into
   * is behind it, so between 20:00 and midnight local the UTC date is already tomorrow: a document
   * dated a day into the future, and on the last evening of a month, a document reported in the
   * wrong period.
   */
  /**
   * Refuse a note on a document its authority rejected (QA-03), or never received (QA-05).
   *
   * A rejected document is not valid — the DGII's «no se considerará válido» (*Informe Técnico
   * e-CF*, §4), and every authority's equivalent — and is in no return. A note on it modifies
   * nothing: the authority holds no document under the number it cites, and a return that
   * subtracted it would subtract a sale it never declared. Nor does it hold one it never received.
   * What the document needs is to be corrected and reissued, or annulled (`InvoiceRejectionService`);
   * either then takes notes again. Asked of the submission, the authority's standing, not of the
   * document's own status: such a document stays issued until a person resolves it. And of the
   * document's own submission: a note may modify one issued on paper during a contingency, whatever
   * became of the e-CF that replaces it.
   */
  private async assertModifiable(original: Invoice, organizationId: string, manager: EntityManager): Promise<void> {
    const submission = await manager.findOne(FiscalSubmission, {
      where: { invoiceId: original.id, organizationId, replacesFiscalNumber: IsNull() },
    });
    const cause = submission ? await unreceivedCauseOf(manager, submission) : null;
    if (!submission || !cause) return;
    throw new ConflictError(
      cause === UnreceivedCause.REJECTED ? 'invoices.note_on_rejected_document' : 'invoices.note_on_unreceived_document',
      {
        document: original.fiscalNumber ?? original.invoiceNumber,
        authority: fiscalAuthorityOf(submission.countryCode),
      },
    );
  }

  private async fiscalToday(organizationId: string, manager?: EntityManager): Promise<string> {
    const repo = manager
      ? manager.getRepository(Organization)
      : this.dataSource.getRepository(Organization);
    const org = await repo.findOne({
      where: { id: organizationId },
      select: ['id', 'country', 'timezone'],
    });
    return fiscalDate(organizationTimeZone(org));
  }

  // ── e-CF ───────────────────────────────────────────────────────────────────

  /**
   * Hand an electronic document to its authority's pipeline, after the sale is committed.
   *
   * Fire-and-forget by design, and on its own connection and tenant context: the request's
   * connection is released as soon as the response is sent, and running on it failed every
   * transmission with «Query runner already released». The outbox row was committed with the
   * invoice, so whatever this attempt does not finish the reconciler does — an authority's outage
   * must not fail a sale that is already made.
   */
  private triggerFiscalTransmission(invoice: Invoice): void {
    if (!this.regimeSubmissionsToSend.delete(invoice.id)) return;
    runAsTenantJob(this.dataSource, invoice.organizationId, () =>
      this.fiscalSubmissions.process(invoice.id, invoice.organizationId),
    ).catch((error) =>
      this.logger.error(`Fiscal transmission for ${invoice.invoiceNumber} failed: ${(error as Error).message}`),
    );
  }
}

interface ResolvedLine {
  productId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  /** The list that had a price for the line, and that price (see `InvoiceLineItem.listPrice`). */
  priceListId: string | null;
  listPrice: number | null;
  discountRate: number;
  taxTreatment: TaxTreatment;
  taxRate: number;
  exciseRate: number;
  /** The product's fixed tax per unit, in the document's currency (FAC-TX-01). */
  exciseUnitAmount: number;
  /** The excises the market computed by code, in place of the two above (N-03). */
  exciseComponents: ExciseComponentInput[] | null;
  /** The item fields the e-invoice states for those excises. */
  exciseAttributes: Record<string, string | number> | null;
  /** The catalogue values the market's regime needs on this line, from the product. */
  fiscalCodes: Record<string, string> | null;
  isService: boolean;
  /** The unit the line is in; its quantity, price and cost are per one of it. */
  unitOfMeasure: string;
  /** The product's stock unit, and how many of it one `unitOfMeasure` holds (INV-14). */
  stockUnit: string;
  stockFactor: number;
  /** The lots or serials the line names, in its unit (V4); null, the ones that expire first. */
  lots: DocumentLot[] | null;
  unitCost: number;
  movesStock: boolean;
}

interface CreditSelection {
  line: InvoiceLineItem;
  quantity: number;
  /** The lots that came back, when the note names them (V4); else the invoice's own. */
  lots?: DocumentLot[] | null;
}

/** Safe ratio: zero when the denominator is zero, which is the correct rate for "nothing charged". */
function proportion(part: number, whole: number): number {
  if (!Number.isFinite(whole) || Math.abs(whole) < 1e-9) return 0;
  const ratio = part / whole;
  return ratio > 0 && ratio <= 1 ? ratio : 0;
}

function round6(value: number): number {
  return roundAmount(value, 6);
}

/**
 * The excises of an issued line as components a credit note charges back: each one's amount per
 * unit of the original quantity, so crediting all of it gives back exactly what was charged.
 */
function creditedExcises(details: LineExciseDetails, originalQuantity: number): ExciseComponentInput[] {
  const quantity = originalQuantity > 0 ? originalQuantity : 1;
  return details.excises.map((excise) => ({
    code: excise.code,
    printedRate: excise.printedRate,
    rateOnBase: 0,
    perUnitAmount: Number(excise.amount) / quantity,
    inConsumptionTaxBase: excise.inConsumptionTaxBase,
  }));
}
