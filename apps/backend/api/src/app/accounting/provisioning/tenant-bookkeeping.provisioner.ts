import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, LessThanOrEqual, MoreThanOrEqual } from 'typeorm';
import { Account } from '../../chart-of-accounts/entities/account.entity';
import { AccountRole } from '../../chart-of-accounts/enums/account-enums';
import { ensureFiscalYearWithPeriods } from './fiscal-calendar';
import { AccountingPeriod, PeriodStatus } from '../entities/accounting-period.entity';
import { FiscalYear } from '../entities/fiscal-year.entity';
import { toIsoDate } from '../../common/dates';
import { Journal, JournalType } from '../../journal-entries/entities/journal.entity';
import { Ledger } from '../entities/ledger.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { OrganizationSettings } from '../../organizations/entities/organization-settings.entity';
import {
  DocumentSequence,
  DocumentType,
} from '../../shared/document-sequences/entities/document-sequence.entity';
import { InternalServerError } from '../../i18n/localized.exception';
import { I18nService } from '../../i18n/i18n.service';
import { DEFAULT_LANGUAGE, LanguageCode } from '@virtex/shared/types';
import { seedTenantDefaults } from '../../database/seeds/tenant-defaults';
import { inflationAccountingOf, languageOfCountry, marketFor } from '../../markets';
import { SYSTEM_JOURNALS } from '../../contracts/ledger-posting/system-journals';

/**
 * Everything a tenant needs in order to record a transaction, created at the moment the tenant is.
 *
 * ## Why this exists
 *
 * A paid signup used to produce an organization with a chart of accounts, taxes, roles and a
 * subscription — and with `organization_settings`, `ledgers`, `journals`, `document_sequences` and
 * `accounting_periods` all empty. Those five tables are read by eleven services and were written by
 * none: there was no endpoint, no screen and no provisioning step that created a single row in any
 * of them. The observable consequence was that the first invoice a customer tried to issue failed
 * with "La configuración de cuentas automáticas para esta organización es incompleta", and the
 * first payment they tried to record failed with "Diario de Cobros (COBROS) no encontrado" — with
 * no way to fix either from the product.
 *
 * ## Design
 *
 * It runs inside the caller's transaction, on the `EntityManager` it is handed, so a tenant is
 * either fully able to keep books or does not exist. It talks to entities directly rather than to
 * the owning modules' services, which is what lets a single provisioner span accounting, journals,
 * organizations and shared sequences without a cycle between those modules.
 *
 * Every step is idempotent — the Stripe webhook and the browser redirect race each other on every
 * real signup, and both reach here — and every default account is resolved from
 * {@link AccountRole}, not from a name or a code, so it works identically for a Dominican chart in
 * Spanish, a US chart in English and a Brazilian chart in Portuguese.
 */
@Injectable()
export class TenantBookkeepingProvisioner {
  private readonly logger = new Logger(TenantBookkeepingProvisioner.name);

  constructor(private readonly i18n: I18nService) {}

  /**
   * The journals every tenant starts with, keyed by the code the product's services look up.
   *
   * The code is an identifier — `VENTAS` is what `InvoicePostingService` looks up, and it stays
   * Spanish whatever language the books are kept in, the way a column name does. The **name** is
   * what an accountant reads in the journal picker, so it carries a translation key and is
   * resolved into the tenant's books language when the tenant is created.
   */
  private static readonly JOURNALS: ReadonlyArray<{
    code: string;
    nameKey: string;
    type: JournalType;
    manual: boolean;
  }> = Object.freeze(Object.values(SYSTEM_JOURNALS));

  /**
   * Prefixes for the internal document numbering, in the language the books are kept in. They were
   * Spanish for every market, so a company in Texas numbered its invoices «FAC-000001» and its
   * journal entries «AS-». The fiscal numbering each authority assigns is separate, and every
   * prefix stays editable per company.
   */
  private static sequencesFor(language: LanguageCode): ReadonlyArray<{ type: DocumentType; prefix: string }> {
    const prefixes: Record<string, Record<DocumentType, string>> = {
      es: {
        [DocumentType.CUSTOMER_INVOICE]: 'FAC-',
        [DocumentType.QUOTE]: 'COT-',
        [DocumentType.CREDIT_NOTE]: 'NC-',
        [DocumentType.DEBIT_NOTE]: 'ND-',
        [DocumentType.VENDOR_BILL]: 'FP-',
        [DocumentType.JOURNAL_ENTRY]: 'AS-',
      },
      en: {
        [DocumentType.CUSTOMER_INVOICE]: 'INV-',
        [DocumentType.QUOTE]: 'QT-',
        [DocumentType.CREDIT_NOTE]: 'CN-',
        [DocumentType.DEBIT_NOTE]: 'DN-',
        [DocumentType.VENDOR_BILL]: 'BILL-',
        [DocumentType.JOURNAL_ENTRY]: 'JE-',
      },
      pt: {
        [DocumentType.CUSTOMER_INVOICE]: 'FAT-',
        [DocumentType.QUOTE]: 'ORC-',
        [DocumentType.CREDIT_NOTE]: 'NC-',
        [DocumentType.DEBIT_NOTE]: 'ND-',
        [DocumentType.VENDOR_BILL]: 'FC-',
        [DocumentType.JOURNAL_ENTRY]: 'LC-',
      },
    };
    const table = prefixes[language] ?? prefixes['es'];
    return (Object.keys(table) as DocumentType[]).map((type) => ({ type, prefix: table[type] }));
  }

  /**
   * Provision the operational bookkeeping of a tenant. Call AFTER the chart of accounts exists —
   * the account roles it stamps are what the settings are derived from.
   */
  async provision(
    organization: Organization,
    baseCurrency: string,
    manager: EntityManager,
  ): Promise<void> {
    const organizationId = organization.id;
    // The statutory language of these books, which is what their ledger and journals are named in.
    const language = await this.provisionBooksLanguage(organization, manager);

    const settings = await this.provisionSettings(organizationId, baseCurrency, manager, organization.country ?? null);
    await this.provisionLedger(organizationId, baseCurrency, language, manager);
    await this.provisionJournals(organizationId, language, manager);
    await this.provisionDocumentSequences(organizationId, language, manager);
    await this.provisionAccountingPeriods(organizationId, new Date(), manager);
    await this.provisionDefaultWarehouse(organizationId, language, manager);
    // The customer, category, till and payroll lines a company works with from day one.
    await seedTenantDefaults(
      manager,
      {
        organizationId,
        country: organization.country ?? null,
        booksLanguage: language,
        baseCurrency: settings.baseCurrency ?? baseCurrency,
        cashAccountId: settings.defaultCashId ?? null,
      },
      (key, lang) => this.i18n.translate(key, lang),
    );
    await this.translateSeededPaymentMethods(organizationId, organization.country ?? null, language, manager);
    await this.provisionFixedAssetCategories(organizationId, organization.country ?? null, language, manager);

    this.logger.log(`Contabilidad operativa provisionada para la organización ${organizationId}.`);
  }

  // ── Books language ───────────────────────────────────────────────────────────

  /**
   * The language the books are kept in, fixed now from the country when nobody set it.
   *
   * `Organization.booksLanguage` was documented as «fixed at provisioning from the country» and was
   * never written: every tenant had it null, and every reader fell back to Spanish. So a US company
   * opened its books in Spanish and was handed a «Consumidor final» as its default customer (QA
   * C-06). It is written here, once, from the country's profile; a language someone chose is kept.
   */
  private async provisionBooksLanguage(
    organization: Organization,
    manager: EntityManager,
  ): Promise<LanguageCode> {
    if (organization.booksLanguage) return organization.booksLanguage;
    const language = languageOfCountry(organization.country) ?? DEFAULT_LANGUAGE;
    await manager.update(Organization, { id: organization.id }, { booksLanguage: language });
    organization.booksLanguage = language;
    return language;
  }

  // ── Default warehouse ────────────────────────────────────────────────────────

  /**
   * The warehouse stock moves through when nothing says otherwise.
   *
   * A branch is optional — a Dominican company numbers its e-NCF per taxpayer and may never declare
   * one — but a stock movement always needs a place, and `StockByWarehouse` made `is_default` the
   * fallback every product kind, receipt and adjustment resolves to. The `StockByWarehouse`
   * migration gave every *existing* tenant that fallback; provisioning it here extends the same
   * invariant to every tenant created afterwards, so the first goods receipt a new company records
   * never dead-ends for want of a warehouse. Idempotent: a tenant that already has one is left as
   * it is, and the partial unique index on `is_default` is the backstop against a second.
   */
  private async provisionDefaultWarehouse(
    organizationId: string,
    language: LanguageCode,
    manager: EntityManager,
  ): Promise<void> {
    // Addressed by the registered entity name rather than the `Warehouse` class: importing
    // supply-chain's entity here makes accounting depend on inventory and closes an
    // accounting↔inventory module cycle (inventory already depends on accounting). The seed is a
    // flat row, so the name keeps provisioning self-contained. See module-boundaries.config.mjs.
    const warehouse = 'Warehouse';
    const exists = await manager.exists(warehouse, { where: { organizationId } });
    if (exists) return;

    await manager.save(
      manager.create(warehouse, {
        organizationId,
        name: this.i18n.translate('ledger.provisioning.warehouse.main', language),
        nameTranslations: this.i18n.translationsOf('ledger.provisioning.warehouse.main', language),
        code: 'PRINCIPAL',
        isActive: true,
        isDefault: true,
        branchId: null,
      }),
    );
  }

  // ── Settings ───────────────────────────────────────────────────────────────

  /**
   * Resolve every account role the tenant's chart declares and write them into the settings row.
   *
   * A role the chart does not carry leaves its column null rather than aborting: the statutory
   * plans (Colombia's PUC, Peru's PCGE) are imported later and may name their accounts differently,
   * and a tenant that can post 90 % of its transactions beats one that cannot be created. The roles
   * the sales cycle actually requires are asserted by {@link assertCanInvoice}.
   */
  private async provisionSettings(
    organizationId: string,
    baseCurrency: string,
    manager: EntityManager,
    country: string | null = null,
  ): Promise<OrganizationSettings> {
    const repo = manager.getRepository(OrganizationSettings);
    const byRole = await this.accountsByRole(organizationId, manager);

    const existing = await repo.findOne({ where: { organizationId } });
    const settings = existing ?? repo.create({ organizationId });

    // An operator who re-pointed a role keeps their choice; only unset columns are filled in.
    settings.baseCurrency = existing?.baseCurrency ?? baseCurrency;
    settings.defaultAccountsReceivableId ??= byRole.get(AccountRole.ACCOUNTS_RECEIVABLE) ?? null;
    settings.defaultAccountsPayableId ??= byRole.get(AccountRole.ACCOUNTS_PAYABLE) ?? null;
    settings.defaultSalesRevenueId ??= byRole.get(AccountRole.SALES_REVENUE) ?? null;
    settings.defaultServiceRevenueId ??= byRole.get(AccountRole.SERVICE_REVENUE) ?? null;
    settings.defaultSalesTaxId ??= byRole.get(AccountRole.TAX_PAYABLE) ?? null;
    settings.defaultPurchaseTaxId ??= byRole.get(AccountRole.TAX_RECEIVABLE) ?? null;
    settings.defaultInventoryId ??= byRole.get(AccountRole.INVENTORY) ?? null;
    settings.defaultCostOfGoodsSoldId ??= byRole.get(AccountRole.COST_OF_GOODS_SOLD) ?? null;
    settings.defaultSalesDiscountsId ??= byRole.get(AccountRole.SALES_DISCOUNTS) ?? null;
    settings.defaultServiceChargePayableId ??= byRole.get(AccountRole.SERVICE_CHARGE_PAYABLE) ?? null;
    settings.defaultTaxWithheldReceivableId ??= byRole.get(AccountRole.WITHHOLDING_RECEIVABLE) ?? null;
    settings.defaultExciseTaxPayableId ??= byRole.get(AccountRole.EXCISE_TAX_PAYABLE) ?? null;
    settings.defaultTaxWithheldPayableId ??= byRole.get(AccountRole.WITHHOLDING_PAYABLE) ?? null;
    settings.defaultCashId ??= byRole.get(AccountRole.CASH) ?? null;
    settings.defaultBankId ??= byRole.get(AccountRole.BANK) ?? null;
    settings.defaultRetainedEarningsAccountId ??= byRole.get(AccountRole.RETAINED_EARNINGS) ?? null;
    settings.defaultForexGainLossAccountId ??= byRole.get(AccountRole.FOREX_GAIN_LOSS) ?? null;
    settings.defaultUnrealizedForexGainLossAccountId ??= byRole.get(AccountRole.UNREALIZED_FOREX_GAIN_LOSS) ?? null;
    settings.defaultGiveawayExpenseAccountId ??= byRole.get(AccountRole.GIVEAWAY_EXPENSE) ?? null;
    settings.defaultDepreciationExpenseAccountId ??= byRole.get(AccountRole.DEPRECIATION_EXPENSE) ?? null;
    settings.defaultAccumulatedDepreciationAccountId ??= byRole.get(AccountRole.ACCUMULATED_DEPRECIATION) ?? null;
    settings.defaultInflationAdjustmentAccountId ??= byRole.get(AccountRole.INFLATION_ADJUSTMENT) ?? null;

    // Restated statements where the market's economy calls for them (IAS 29; FIN-AC-04): its
    // index, and — for a company whose books are kept in the currency that index measures — its
    // policy. A company keeping its books in another currency (a dollar functional currency) is not
    // restated by a peso index. Only a NEW settings row takes the policy: re-provisioning keeps the
    // one the company chose, `NONE` included.
    const inflation = inflationAccountingOf(country);
    if (inflation) {
      const booksCurrency = (settings.baseCurrency ?? baseCurrency ?? '').toUpperCase();
      settings.inflationIndexSeriesCode ??= inflation.series.code;
      if (!existing && booksCurrency === inflation.series.currency) {
        settings.inflationAdjustmentPolicy = inflation.defaultPolicy;
      }
    }

    // Payroll: derived from the same roles the chart stamps, so a tenant can run payroll without
    // hand-picking seven accounts — and re-pointing any of them survives a re-provision.
    settings.defaultSalaryExpenseAccountId ??= byRole.get(AccountRole.SALARY_EXPENSE) ?? null;
    settings.defaultEmployerContributionsExpenseAccountId ??=
      byRole.get(AccountRole.EMPLOYER_CONTRIBUTIONS_EXPENSE) ?? null;
    settings.defaultPayrollNetPayableAccountId ??= byRole.get(AccountRole.PAYROLL_NET_PAYABLE) ?? null;
    settings.defaultPensionContributionsPayableAccountId ??= byRole.get(AccountRole.PENSION_CONTRIBUTIONS_PAYABLE) ?? null;
    settings.defaultHealthContributionsPayableAccountId ??= byRole.get(AccountRole.HEALTH_CONTRIBUTIONS_PAYABLE) ?? null;
    settings.defaultCustomerAdvancesAccountId ??= byRole.get(AccountRole.CUSTOMER_ADVANCES) ?? null;
    settings.defaultGoodsReceivedNotInvoicedAccountId ??=
      byRole.get(AccountRole.GOODS_RECEIVED_NOT_INVOICED) ?? null;
    settings.defaultOpeningBalanceEquityAccountId ??=
      byRole.get(AccountRole.OPENING_BALANCE_EQUITY) ?? null;
    settings.defaultInventoryAdjustmentAccountId ??=
      byRole.get(AccountRole.INVENTORY_ADJUSTMENT) ?? null;
    settings.defaultCashOverShortAccountId ??= byRole.get(AccountRole.CASH_OVER_SHORT) ?? null;
    settings.defaultOtherPayrollContributionsPayableAccountId ??= byRole.get(AccountRole.OTHER_PAYROLL_CONTRIBUTIONS_PAYABLE) ?? null;
    settings.defaultPayrollTaxWithholdingPayableAccountId ??=
      byRole.get(AccountRole.PAYROLL_TAX_WITHHOLDING_PAYABLE) ?? null;

    return repo.save(settings);
  }

  /** All role-tagged accounts of a tenant, as role → account id. */
  private async accountsByRole(
    organizationId: string,
    manager: EntityManager,
  ): Promise<Map<AccountRole, string>> {
    const rows = await manager
      .getRepository(Account)
      .createQueryBuilder('account')
      .select(['account.id', 'account.systemRole'])
      .where('account.organizationId = :organizationId', { organizationId })
      .andWhere('account.systemRole IS NOT NULL')
      .getMany();

    const map = new Map<AccountRole, string>();
    for (const row of rows) {
      if (row.systemRole) map.set(row.systemRole, row.id);
    }
    return map;
  }

  // ── Ledger ─────────────────────────────────────────────────────────────────

  private async provisionLedger(
    organizationId: string,
    baseCurrency: string,
    language: LanguageCode,
    manager: EntityManager,
  ): Promise<Ledger> {
    const repo = manager.getRepository(Ledger);
    const existing = await repo.findOne({ where: { organizationId, isDefault: true } });
    if (existing) return existing;

    return repo.save(
      repo.create({
        organizationId,
        name: this.i18n.translate('ledger.provisioning.default_ledger_name', language),
        nameTranslations: this.i18n.translationsOf('ledger.provisioning.default_ledger_name', language),
        description: this.i18n.translate(
          'ledger.provisioning.default_ledger_description',
          language,
        ),
        currency: baseCurrency,
        isDefault: true,
        isActive: true,
      }),
    );
  }

  // ── Journals ───────────────────────────────────────────────────────────────

  private async provisionJournals(
    organizationId: string,
    language: LanguageCode,
    manager: EntityManager,
  ): Promise<void> {
    const repo = manager.getRepository(Journal);
    const existing = await repo.find({ where: { organizationId }, select: ['code'] });
    const known = new Set(existing.map((j) => j.code));

    const missing = TenantBookkeepingProvisioner.JOURNALS.filter((j) => !known.has(j.code));
    if (missing.length === 0) return;

    await repo.save(
      missing.map((j) =>
        repo.create({
          organizationId,
          code: j.code,
          type: j.type,
          acceptsManualEntries: j.manual,
          name: this.i18n.translate(j.nameKey, language),
          // The name in the books language is the record; a reader in another language reads it in
          // theirs.
          nameTranslations: this.i18n.translationsOf(j.nameKey, language),
        }),
      ),
    );
  }

  /**
   * The payment methods the market seeds, in every language but the books'.
   *
   * The seed writes them — in the books language — with the rest of a company's working data, and
   * the same seed backfills older companies from migrations that run before this column exists; so
   * the translations are added here, after it, to the methods the seed wrote and nobody renamed.
   */
  private async translateSeededPaymentMethods(
    organizationId: string,
    country: string | null,
    language: LanguageCode,
    manager: EntityManager,
  ): Promise<void> {
    for (const method of marketFor(country).payments.defaults) {
      const translations = this.i18n.translationsOf(method.nameKey, language);
      if (Object.keys(translations).length === 0) continue;
      await manager.query(
        `UPDATE "payment_methods" SET "name_translations" = $4::jsonb
          WHERE "organization_id" = $1 AND "code" = $2 AND "name" = $3 AND "name_translations" = '{}'::jsonb`,
        [organizationId, method.code, this.i18n.translate(method.nameKey, language), JSON.stringify(translations)],
      );
    }
  }

  // ── Fixed-asset categories ───────────────────────────────────────────────────

  /**
   * The tax authority's depreciation categories, where the market fixes them (audit 2026-11-07,
   * FINB-16): a Dominican company starts with the DGII's three, a Mexican one with the SAT's, each
   * named in the books language and translated, its tax book at the authority's rate. The company
   * gives each its own life, method and accounts. Idempotent: a category it already has — or
   * renamed — is left as it is.
   *
   * Written as rows rather than through the fixed-asset module's entities, as the warehouse is: the
   * provisioner spans modules without depending on them.
   */
  private async provisionFixedAssetCategories(
    organizationId: string,
    country: string | null,
    language: LanguageCode,
    manager: EntityManager,
  ): Promise<void> {
    const tax = marketFor(country).accounting.taxDepreciation;
    if (!tax) return;
    // A conditional category (accelerated depreciation for listed goods) is the company's to adopt.
    for (const category of tax.categories.filter((entry) => !entry.conditional)) {
      await manager.query(
        `INSERT INTO "fixed_asset_categories"
           ("organization_id", "code", "name", "name_translations", "tax_category_code", "tax_method", "tax_annual_rate")
         VALUES ($1, $2, $3, $4::jsonb, $2, $5, $6)
         ON CONFLICT ("organization_id", "code") DO NOTHING`,
        [
          organizationId,
          category.code,
          this.i18n.translate(category.nameKey, language),
          JSON.stringify(this.i18n.translationsOf(category.nameKey, language)),
          category.method,
          category.annualRate,
        ],
      );
    }
  }

  // ── Document sequences ─────────────────────────────────────────────────────

  private async provisionDocumentSequences(
    organizationId: string,
    language: LanguageCode,
    manager: EntityManager,
  ): Promise<void> {
    const repo = manager.getRepository(DocumentSequence);
    const existing = await repo.find({ where: { organizationId }, select: ['type'] });
    const known = new Set(existing.map((s) => s.type));

    const missing = TenantBookkeepingProvisioner.sequencesFor(language).filter((s) => !known.has(s.type));
    if (missing.length === 0) return;

    await repo.save(
      missing.map((s) =>
        repo.create({ organizationId, type: s.type, prefix: s.prefix, nextNumber: 1 }),
      ),
    );
  }

  // ── Accounting periods ─────────────────────────────────────────────────────

  /**
   * Twelve monthly periods for the calendar year the tenant is created in, all open.
   *
   * `PeriodLockGuard` treats "no periods at all" as permissive, which meant every tenant operated
   * with no period control whatsoever and the first period a user created retroactively locked
   * every transaction dated outside it. Creating the year up front makes the guard meaningful from
   * the first document, and makes the year-end close a real operation rather than a no-op.
   */
  async provisionAccountingPeriods(
    organizationId: string,
    reference: Date,
    manager: EntityManager,
  ): Promise<number> {
    const year = reference.getUTCFullYear();
    const { periodsCreated } = await ensureFiscalYearWithPeriods(manager, organizationId, `${year}-01-01`, 12);
    return periodsCreated;
  }

  /**
   * Assert that the tenant can actually issue a sales document, naming precisely what is missing.
   *
   * Used by the provisioning verifier and by the readiness endpoint, so "can this tenant invoice?"
   * has one answer computed in one place instead of being discovered as a 400 at the till.
   */
  async assertCanInvoice(organizationId: string, manager: EntityManager): Promise<void> {
    const missing = await this.invoicingGaps(organizationId, manager);
    if (missing.length > 0) {
      throw new InternalServerError('shared.organization_not_ready_invoice_missing_p1', { p1: missing });
    }
  }

  /**
   * What stops this tenant from invoicing, as catalogue keys (`invoices.gaps.*`). Empty means ready.
   * Keys and not Spanish phrases: the list reaches readers in every language (QA A-17).
   */
  private async leviesServiceCharge(organizationId: string, manager: EntityManager): Promise<boolean> {
    const [organization] = await manager.query(`SELECT "country" FROM "organizations" WHERE "id" = $1`, [organizationId]);
    return marketFor(organization?.country).taxes.serviceChargeRate > 0;
  }

  async invoicingGaps(organizationId: string, manager: EntityManager): Promise<string[]> {
    const gaps: string[] = [];

    const settings = await manager
      .getRepository(OrganizationSettings)
      .findOne({ where: { organizationId } });
    if (!settings) {
      gaps.push('invoices.gaps.accounting_settings');
    } else {
      if (!settings.defaultAccountsReceivableId) gaps.push('invoices.gaps.receivables_account');
      if (!settings.defaultSalesRevenueId) gaps.push('invoices.gaps.sales_revenue_account');
      if (!settings.defaultSalesTaxId) gaps.push('invoices.gaps.sales_tax_account');

      // Asked for here rather than discovered mid-sale.
      //
      // Issuance refuses to post withholding, the service charge or excise to a substitute
      // account — booking withheld tax to Accounts Receivable overstates a debt the customer will
      // never pay, and the propina is a liability to staff, not revenue. Refusing is right; doing
      // it at the moment someone presses "Emitir", with a fiscal number about to be consumed, is
      // not. Every market this product sells into withholds at source and most tip legally, so
      // these are not exotic.
      if (!settings.defaultTaxWithheldReceivableId) {
        gaps.push('invoices.gaps.tax_withheld_account');
      }
      // Only where the market levies a legal service charge (DO, CR): the opening chart no longer
      // gives everyone a «Propina Legal» account (audit 2026-11-07, LOC-02), and a market with no
      // charge must not be told it is missing one.
      if (!settings.defaultServiceChargePayableId && (await this.leviesServiceCharge(organizationId, manager))) {
        gaps.push('invoices.gaps.service_charge_account');
      }
      if (!settings.defaultSalesDiscountsId) {
        gaps.push('invoices.gaps.sales_discounts_account');
      }
      // Selling goods relieves stock and posts its cost in the same transaction; without these the
      // issue is refused (INV-03), so say so before the fiscal number is about to be consumed.
      if (!settings.defaultCostOfGoodsSoldId) gaps.push('invoices.gaps.cost_of_sales_account');
      if (!settings.defaultInventoryId) gaps.push('invoices.gaps.inventory_account');
    }

    const ledgers = await manager
      .getRepository(Ledger)
      .count({ where: { organizationId, isDefault: true } });
    if (ledgers === 0) gaps.push('invoices.gaps.default_ledger');

    const salesJournal = await manager
      .getRepository(Journal)
      .count({ where: { organizationId, code: 'VENTAS' } });
    if (salesJournal === 0) gaps.push('invoices.gaps.sales_journal');

    const sequences = await manager
      .getRepository(DocumentSequence)
      .count({ where: { organizationId, type: DocumentType.CUSTOMER_INVOICE } });
    if (sequences === 0) gaps.push('invoices.gaps.invoice_sequence');

    // A configured chart still cannot post an invoice without a fiscal year and an open period for
    // the invoice date — the "no pertenece a ningún período" dead end. The posting path now opens a
    // missing year on demand, but naming these here puts them on the onboarding checklist instead
    // of letting them surface at the till. `today` is the date a self-service invoice defaults to.
    const today = toIsoDate(new Date());

    const fiscalYears = await manager
      .getRepository(FiscalYear)
      .count({ where: { organizationId } });
    if (fiscalYears === 0) gaps.push('invoices.gaps.fiscal_year');

    const openPeriodToday = await manager.getRepository(AccountingPeriod).count({
      where: {
        organizationId,
        status: PeriodStatus.OPEN,
        startDate: LessThanOrEqual(today as unknown as Date),
        endDate: MoreThanOrEqual(today as unknown as Date),
      },
    });
    if (openPeriodToday === 0) gaps.push('invoices.gaps.open_period');

    return gaps;
  }
}
