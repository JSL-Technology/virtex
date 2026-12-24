import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Invoice, InvoiceType } from '../entities/invoice.entity';
import { Account } from '../../chart-of-accounts/entities/account.entity';
import { AccountRole } from '../../chart-of-accounts/enums/account-enums';
import { ModuleSlug, AccountingPostingPort } from '../../journal-entries/accounting-posting.port';
import {
  CreateJournalEntryDto,
  CreateJournalEntryLineDto,
} from '../../journal-entries/dto/create-journal-entry.dto';
import {
  allocate,
  roundToCurrency,
  sumInCurrency,
  toMinorUnits,
} from '../../common/money';
import { BadRequestError } from '../../i18n/localized.exception';
import { LedgerNarrativeService } from '../../journal-entries/ledger-narrative.service';
import { OrgSettingsService } from '../../organizations/services/org-settings.service';
import { LedgerLookupService } from '../../accounting/services/ledger-lookup.service';
import { JournalLookupService } from '../../journal-entries/services/journal-lookup.service';
import { OrganizationSettings } from '../../organizations/entities/organization-settings.entity';
import type { Ledger } from '../../accounting/entities/ledger.entity';
import type { SystemJournalCode } from '../../contracts/ledger-posting/system-journals';
import { described, LedgerText } from '../../contracts/ledger-posting/ledger-text';
import { composeKey } from '@virtex/shared/types';

/**
 * Turns a sales document into a balanced ledger entry.
 *
 * ## What was wrong
 *
 * Issuing an invoice posted nothing at all. `InvoicesService` emitted `invoice.created` and no
 * listener existed anywhere in the repository; it imported `JournalEntriesService` and never
 * injected it; it called `getOrgAccountingConfig()` — which validates that the receivable, revenue
 * and tax accounts are configured — and threw the result away. Meanwhile collecting a payment DID
 * post, crediting Accounts Receivable. So every collection credited a receivable that had never
 * been debited: the ledger went further out of balance with each payment, and the consumption tax
 * charged to customers was never recognised as a liability. For an accounting product that is not a
 * missing feature, it is the product not working.
 *
 * ## The entries
 *
 * A sale posts two entries, because they live in different currencies and have different lives:
 *
 * **Revenue entry** (transaction currency, `VENTAS` journal)
 * ```
 *   Dr  Accounts receivable            net receivable
 *   Dr  Tax withheld by customer       ITBIS retenido
 *   Dr  Income tax withheld            ISR retenido
 *   Dr  Sales discounts (contra)       document discount
 *       Cr  Sales revenue                          goods invoiced
 *       Cr  Service revenue                        services invoiced
 *       Cr  Tax payable                            output tax + excise
 *       Cr  Service charge payable                 propina legal
 * ```
 *
 * **Cost entry** (base currency, `GENERAL` journal), only when goods actually left inventory
 * ```
 *   Dr  Cost of goods sold             cost of what shipped
 *       Cr  Inventory                              same
 * ```
 *
 * A credit note posts the mirror image of both. Amounts are always positive and the direction is
 * carried by which side of the entry they land on — storing negative debits would make every
 * report that sums a column silently wrong.
 */
@Injectable()
export class InvoicePostingService {
  private readonly logger = new Logger(InvoicePostingService.name);

  constructor(
    private readonly posting: AccountingPostingPort,
    private readonly narrative: LedgerNarrativeService,
    private readonly orgSettings: OrgSettingsService,
    private readonly ledgerLookup: LedgerLookupService,
    private readonly journalLookup: JournalLookupService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Post the document and stamp the resulting entry ids on it. Returns the invoice unchanged when
   * there is nothing to post (a zero-value document with no cost).
   */
  async post(invoice: Invoice, manager: EntityManager): Promise<Invoice> {
    const settings = await this.requireSettings(invoice.organizationId, manager);
    const ledger = await this.requireDefaultLedger(invoice.organizationId, manager);
    const isCredit = invoice.type === InvoiceType.CREDIT_NOTE;

    const revenueEntry = await this.postRevenue(invoice, settings, ledger, manager, isCredit);
    if (revenueEntry) invoice.journalEntryId = revenueEntry;

    const costEntry = await this.postCost(invoice, settings, ledger, manager, isCredit);
    if (costEntry) invoice.costJournalEntryId = costEntry;

    return invoice;
  }

  /**
   * Cancel an issued invoice without a credit note (audit 2026-11-07, FAC-INV-05): the mirror of its
   * revenue and cost entries, dated the day it is cancelled — the period it was issued in may
   * already be closed or declared — with keys of their own, so a retry does not post them twice
   * and they are never mistaken for the issue's.
   */
  async postCancellation(invoice: Invoice, date: string, manager: EntityManager): Promise<{ revenueEntryId: string | null; costEntryId: string | null }> {
    const settings = await this.requireSettings(invoice.organizationId, manager);
    const ledger = await this.requireDefaultLedger(invoice.organizationId, manager);
    const cancellation = { date };
    // The mirror of what the issue posted: a sale's entries reversed are a credit, a credit note's
    // reversed — a note the authority rejected and the issuer annulled (N-02) — are a debit.
    const reverse = invoice.type !== InvoiceType.CREDIT_NOTE;
    return {
      revenueEntryId: await this.postRevenue(invoice, settings, ledger, manager, reverse, cancellation),
      costEntryId: await this.postCost(invoice, settings, ledger, manager, reverse, cancellation),
    };
  }

  // ── Revenue / receivable ───────────────────────────────────────────────────

  private async postRevenue(
    invoice: Invoice,
    settings: OrganizationSettings,
    ledger: Ledger,
    manager: EntityManager,
    isCredit: boolean,
    cancellation?: { date: string },
  ): Promise<string | null> {
    const currency = invoice.currencyCode;
    const debits: PostingLine[] = [];
    const credits: PostingLine[] = [];

    if (invoice.consideration === 'GRATUITOUS') {
      return this.postGratuitousTax(invoice, settings, manager, isCredit, cancellation);
    }

    push(debits, settings.defaultAccountsReceivableId, invoice.netReceivable, 'Cuenta por cobrar', invoice.customerId);

    // Withholding is an ASSET, not a receivable from the customer.
    //
    // These two used to fall back to Accounts Receivable when the withholding account was not
    // configured. The entry balanced, so nothing complained — and AR was then overstated by an
    // amount the customer will never pay, because they already remitted it to the authority on our
    // behalf. The aging showed it as perpetually overdue debt, and the credit recoverable against
    // the IT-1 / IR-17 (or the DIOT, the exógena, the PLE) was identifiable in no account at all.
    // Collections already refuses to post without this account; issuance now does the same, and
    // `invoicingGaps` asks for it up front so the refusal never arrives mid-sale.
    const withholding = invoice.taxWithheld + invoice.incomeTaxWithheld;
    if (roundToCurrency(withholding, currency) > 0) {
      if (!settings.defaultTaxWithheldReceivableId) {
        throw new BadRequestError('invoices.no_account_configured_withholding_suffered_document');
      }
      push(
        debits,
        settings.defaultTaxWithheldReceivableId,
        invoice.taxWithheld,
        'Impuesto retenido por el cliente',
      );
      push(
        debits,
        settings.defaultTaxWithheldReceivableId,
        invoice.incomeTaxWithheld,
        'Retención de renta',
      );
    }

    // A commercial discount now reduces the taxable base, so `goodsTotal` and `servicesTotal` are
    // already net of it and revenue is credited net. The contra-revenue line records the discount
    // for the reader of the income statement; without it, `subtotal` and the revenue accounts
    // disagree about what was billed.
    push(
      debits,
      settings.defaultSalesDiscountsId ?? settings.defaultSalesRevenueId,
      invoice.discountTotal,
      'Descuento comercial',
    );
    //
    // Revenue is credited GROSS and the discount debited to its contra account, which is how an
    // income statement shows gross sales and the discounts granted on them as separate lines. The
    // discount is split between goods and services in proportion to their net bases, by largest
    // remainder, so the two credits plus the contra debit always add back to `subtotal` exactly.
    const [goodsDiscount, servicesDiscount] = allocate(
      invoice.discountTotal,
      [invoice.goodsTotal, invoice.servicesTotal],
      currency,
    );
    push(
      credits,
      settings.defaultSalesRevenueId,
      roundToCurrency(invoice.goodsTotal + goodsDiscount, currency),
      'Ingresos por ventas',
    );
    push(
      credits,
      settings.defaultServiceRevenueId ?? settings.defaultSalesRevenueId,
      roundToCurrency(invoice.servicesTotal + servicesDiscount, currency),
      'Ingresos por servicios',
    );
    push(credits, settings.defaultSalesTaxId, invoice.tax, 'Impuesto sobre las ventas');

    // Excise (ISC / IEPS / ICE). It is inside `total`, so leaving it uncredited put the entry out
    // of balance by exactly the excise — which is why an invoice subject to one could not be
    // issued at all, and reported the failure as an arithmetic disagreement.
    if (roundToCurrency(invoice.excise, currency) > 0) {
      const exciseAccountId = await this.resolveAccount(
        manager,
        invoice.organizationId,
        AccountRole.EXCISE_TAX_PAYABLE,
        settings.defaultExciseTaxPayableId,
      );
      if (!exciseAccountId) {
        throw new BadRequestError('invoices.no_account_configured_excise_tax_payable');
      }
      push(credits, exciseAccountId, invoice.excise, 'Impuesto selectivo al consumo');
    }

    if (roundToCurrency(invoice.serviceCharge, currency) > 0) {
      // Never revenue: it is collected for the staff and owed to them.
      if (!settings.defaultServiceChargePayableId) {
        throw new BadRequestError('invoices.no_account_configured_legal_service_charge');
      }
      push(
        credits,
        settings.defaultServiceChargePayableId,
        invoice.serviceCharge,
        'Propina legal por pagar',
      );
    }

    return this.record(invoice, debits, credits, manager, isCredit, cancellation);
  }

  /**
   * A delivery free of charge (F-07): the consumption tax the law charges on its stated value, which
   * no customer pays, so the company bears it — Dr giveaway expense / Cr the tax and the excise
   * payable. No receivable and no revenue: nothing was sold and nobody owes anything. The goods
   * themselves are charged to the same expense by the cost entry (`postCost`).
   */
  private async postGratuitousTax(
    invoice: Invoice,
    settings: OrganizationSettings,
    manager: EntityManager,
    isCredit: boolean,
    cancellation?: { date: string },
  ): Promise<string | null> {
    const currency = invoice.currencyCode;
    const borne = roundToCurrency(invoice.tax + invoice.excise, currency);
    if (borne <= 0) return null;

    const giveawayId = await this.giveawayAccount(invoice, settings, manager);
    const debits: PostingLine[] = [];
    const credits: PostingLine[] = [];
    push(debits, giveawayId, borne, 'Impuestos de la entrega gratuita');
    push(credits, settings.defaultSalesTaxId, invoice.tax, 'Impuesto sobre las ventas');
    if (roundToCurrency(invoice.excise, currency) > 0) {
      const exciseAccountId = await this.resolveAccount(
        manager,
        invoice.organizationId,
        AccountRole.EXCISE_TAX_PAYABLE,
        settings.defaultExciseTaxPayableId,
      );
      if (!exciseAccountId) {
        throw new BadRequestError('invoices.no_account_configured_excise_tax_payable');
      }
      push(credits, exciseAccountId, invoice.excise, 'Impuesto selectivo al consumo');
    }
    return this.record(invoice, debits, credits, manager, isCredit, cancellation);
  }

  /** Where a delivery free of charge is charged; refused by name when the company has none. */
  private async giveawayAccount(invoice: Invoice, settings: OrganizationSettings, manager: EntityManager): Promise<string> {
    const accountId = await this.resolveAccount(
      manager,
      invoice.organizationId,
      AccountRole.GIVEAWAY_EXPENSE,
      settings.defaultGiveawayExpenseAccountId,
    );
    if (!accountId) throw new BadRequestError('invoices.gratuitous.no_giveaway_account');
    return accountId;
  }

  /** The sales entry, checked to the minor unit and posted under the document's own key. */
  private async record(
    invoice: Invoice,
    debits: PostingLine[],
    credits: PostingLine[],
    manager: EntityManager,
    isCredit: boolean,
    cancellation?: { date: string },
  ): Promise<string | null> {
    const currency = invoice.currencyCode;
    if (debits.length === 0 && credits.length === 0) return null;

    // A last check in the document's own currency, exact to the minor unit.
    //
    // It used to allow half a minor unit of slack and report the failure as "the entry does not
    // balance", which was almost never the real cause: `push` drops a line whose account is not
    // configured, so a missing account presented itself as an arithmetic error. Every account this
    // entry needs is now demanded by name above, so a difference here really is an arithmetic
    // disagreement with the tax engine — and `JournalEntriesService` would reject it anyway.
    const debitSum = sumInCurrency(debits.map((line) => line.amount), currency);
    const creditSum = sumInCurrency(credits.map((line) => line.amount), currency);
    if (toMinorUnits(debitSum, currency) !== toMinorUnits(creditSum, currency)) {
      throw new BadRequestError('invoices.entry_document_invoice_number_does_not', {
        invoiceNumber: invoice.invoiceNumber,
        debit: debitSum,
        credit: creditSum,
      });
    }

    const journal = await this.requireJournal(invoice.organizationId, 'VENTAS', manager);
    const dto: CreateJournalEntryDto = {
      date: new Date(`${cancellation?.date ?? invoice.issueDate}T00:00:00.000Z`).toISOString(),
      ...described(cancellation ? await this.describeCancellation(manager, invoice) : await this.describe(manager, invoice)),
      journalId: journal.id,
      currencyCode: currency,
      exchangeRate: invoice.exchangeRate,
      lines: this.toLines(debits, credits, isCredit),
    };

    const entry = await this.posting.createWithManager(
      manager,
      dto,
      invoice.organizationId,
      {
        actorUserId: null,
        module: ModuleSlug.AR,
        systemReason: cancellation ? 'invoice-cancelled' : 'invoice-issued',
        source: { type: 'SALES_INVOICE', id: invoice.id },
        idempotencyKey: cancellation ? `invoice:${invoice.id}:cancellation-revenue` : `invoice:${invoice.id}:revenue`,
      },
    );
    this.logger.log(
      `Documento ${invoice.invoiceNumber} contabilizado en el asiento ${entry.id.substring(0, 8)}.`,
    );
    return entry.id;
  }

  // ── Cost of sale ───────────────────────────────────────────────────────────

  private async postCost(
    invoice: Invoice,
    settings: OrganizationSettings,
    ledger: Ledger,
    manager: EntityManager,
    isCredit: boolean,
    cancellation?: { date: string },
  ): Promise<string | null> {
    const cost = roundToCurrency(invoice.costOfSale, settings.baseCurrency);
    if (cost <= 0) return null;
    // Goods given away are not a cost of anything sold: they go to the giveaway expense, so the
    // gross margin stays the margin on sales (F-07).
    const expenseAccountId =
      invoice.consideration === 'GRATUITOUS'
        ? await this.giveawayAccount(invoice, settings, manager)
        : settings.defaultCostOfGoodsSoldId;
    if (!expenseAccountId || !settings.defaultInventoryId) {
      // The goods have already left the stock ledger in this transaction. Posting the sale without
      // its cost would leave the inventory account overstated by exactly that amount, silently —
      // it used to be a log warning (audit 2026-10-31, INV-03). Refusing rolls the stock movement
      // back with it, and the message says which configuration is missing.
      throw new BadRequestError('invoices.cost_accounts_not_configured', {
        invoice: invoice.invoiceNumber,
      });
    }

    const journal = await this.requireJournal(invoice.organizationId, 'GENERAL', manager);
    const words = await this.narrative.describeAll(manager, invoice.organizationId, {
      cost: { key: 'ledger.sales.cost_of_sales' },
      giveaway: { key: 'ledger.sales.goods_given_away' },
      stock: { key: 'ledger.sales.stock_released' },
    });
    const debits: PostingLine[] = [
      { accountId: expenseAccountId, amount: cost, ...described(invoice.consideration === 'GRATUITOUS' ? words.giveaway : words.cost) },
    ];
    const credits: PostingLine[] = [
      { accountId: settings.defaultInventoryId, amount: cost, ...described(words.stock) },
    ];

    const dto: CreateJournalEntryDto = {
      date: new Date(`${cancellation?.date ?? invoice.issueDate}T00:00:00.000Z`).toISOString(),
      ...described(await this.narrative.describe(
        manager,
        invoice.organizationId,
        'ledger.sales.cost_of',
        { document: cancellation ? await this.describeCancellation(manager, invoice) : await this.describe(manager, invoice) },
      )),
      journalId: journal.id,
      currencyCode: settings.baseCurrency,
      exchangeRate: 1,
      lines: this.toLines(debits, credits, isCredit),
    };

    const entry = await this.posting.createWithManager(
      manager,
      dto,
      invoice.organizationId,
      {
        actorUserId: null,
        module: ModuleSlug.AR,
        systemReason: cancellation ? 'invoice-cancelled' : 'invoice-cost-of-sale',
        source: { type: 'SALES_INVOICE', id: invoice.id },
        idempotencyKey: cancellation ? `invoice:${invoice.id}:cancellation-cost` : `invoice:${invoice.id}:cost`,
      },
    );
    return entry.id;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /**
   * Build the journal lines. `reverse` swaps debit and credit wholesale, which is what turns the
   * sale entry into the credit-note entry without duplicating the account mapping.
   *
   * ## No valuations
   *
   * The amounts here are in the **document's** currency, and `JournalEntriesService` converts them
   * to the ledger's and derives the primary valuation from the result. This method used to also
   * hand it a valuation it had converted itself, and the engine multiplied that by the rate a
   * second time: every foreign-currency sales invoice reached the general ledger at `amount ×
   * rate²`. Both sides scaled equally, so the entry balanced and no report could see it — a
   * DOP-based tenant invoicing USD 1,000 at 60 booked 3,600,000 pesos of revenue instead of 60,000.
   *
   * A valuation belongs here only for a ledger *other* than the primary one, expressed in that
   * ledger's own currency. A sales invoice has nothing of the kind to say.
   */
  private toLines(
    debits: PostingLine[],
    credits: PostingLine[],
    reverse: boolean,
  ): CreateJournalEntryLineDto[] {
    const build = (line: PostingLine, isDebit: boolean): CreateJournalEntryLineDto => ({
      accountId: line.accountId,
      debit: isDebit ? line.amount : 0,
      credit: isDebit ? 0 : line.amount,
      description: line.description,
      customerId: line.customerId,
    });

    return [
      ...debits.map((line) => build(line, !reverse)),
      ...credits.map((line) => build(line, reverse)),
    ];
  }

  /**
   * The account the company's settings point the role at, else the chart's account of that role.
   *
   * The settings win. They are what the settings screen shows and what a person re-points; the
   * role used to be read first, so an account chosen there was ignored for as long as the chart
   * still carried the template's account of the role.
   */
  private async resolveAccount(
    manager: EntityManager,
    organizationId: string,
    role: AccountRole,
    configuredId: string | null | undefined,
  ): Promise<string | null> {
    if (configuredId) return configuredId;
    const account = await (manager ?? this.dataSource.manager).findOne(Account, {
      where: { organizationId, systemRole: role },
    });
    return account?.id ?? null;
  }

  /**
   * The narrative that names the document, in the language the books are kept in.
   *
   * It was three Spanish literals and a template string, so a tenant in the United States read its
   * own general ledger in a language nobody at the company speaks. `LedgerNarrativeService`
   * resolves it against `Organization.booksLanguage` — the statutory language of the record, not
   * the reader's — so an entry says the same thing in six years as it does today.
   */
  private describe(manager: EntityManager, invoice: Invoice): Promise<LedgerText> {
    const kind =
      invoice.type === InvoiceType.CREDIT_NOTE
        ? 'CREDIT_NOTE'
        : invoice.type === InvoiceType.DEBIT_NOTE
          ? 'DEBIT_NOTE'
          : 'INVOICE';
    // A key composed from data, so composed as one: `ledger.sales.credit_note`, as the catalogue
    // spells it.
    return this.narrative.describe(manager, invoice.organizationId, composeKey('ledger.sales', kind), {
      number: invoice.invoiceNumber,
      // The fiscal number in parentheses when there is one, and nothing at all when there is not —
      // an empty pair of brackets reads as a field that failed to fill.
      fiscal: invoice.fiscalNumber ? ` (${invoice.fiscalNumber})` : '',
      customer: invoice.customerName,
    });
  }

  private describeCancellation(manager: EntityManager, invoice: Invoice): Promise<LedgerText> {
    return this.narrative.describe(manager, invoice.organizationId, 'ledger.sales.cancellation', {
      number: invoice.invoiceNumber,
      fiscal: invoice.fiscalNumber ? ` (${invoice.fiscalNumber})` : '',
      customer: invoice.customerName,
    });
  }

  private async requireSettings(
    organizationId: string,
    manager: EntityManager,
  ): Promise<OrganizationSettings> {
    const settings = await this.orgSettings.getForOrg(organizationId, manager);

    if (
      !settings ||
      !settings.defaultAccountsReceivableId ||
      !settings.defaultSalesRevenueId ||
      !settings.defaultSalesTaxId
    ) {
      throw new BadRequestError('invoices.organization_accounting_setup_incomplete_accounts_receivable');
    }
    return settings;
  }

  private async requireDefaultLedger(organizationId: string, manager: EntityManager) {
    const ledger = await this.ledgerLookup.findDefault(organizationId, manager);
    if (!ledger) {
      throw new BadRequestError('invoices.organization_has_no_default_ledger_create');
    }
    return ledger;
  }

  private async requireJournal(organizationId: string, code: SystemJournalCode, manager: EntityManager) {
    const journal = await this.journalLookup.findByCode(organizationId, code, manager);
    if (!journal) {
      throw new BadRequestError('invoices.no_journal_code_organization_create_under', { code });
    }
    return journal;
  }
}

interface PostingLine {
  accountId: string;
  amount: number;
  description: string;
  /** Whom the amount is with, on the receivable. */
  customerId?: string;
}

/**
 * Append a line, skipping zero amounts.
 *
 * It used to skip an unmapped account too, which turned "this tenant has no service-charge account"
 * into "the entry does not balance" — a message pointing at arithmetic when the cause was
 * configuration. Every account this entry needs is now demanded by name at the point it is needed,
 * so an id arriving here null is a programming error and says so.
 */
function push(
  target: PostingLine[],
  accountId: string | null | undefined,
  amount: number,
  description: string,
  customerId?: string,
): void {
  if (!Number.isFinite(amount) || amount <= 0) return;
  if (!accountId) {
    throw new BadRequestError('invoices.account_description_not_configured', { description });
  }
  target.push({ accountId, amount, description, customerId });
}

