
import type { DepreciationConvention, InflationAdjustmentPolicy, RegionalFormat } from '@virtex/shared/types';
import { DEFAULT_REMINDER_DAYS, REMINDER_DAY_MAX, REMINDER_DAY_MIN, REMINDER_STEPS_MAX } from '../../contracts/collections/reminder-schedule.contract';
import {
  Check,
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToOne,
  JoinColumn,
  Index,
  RelationId,
  ManyToOne,
} from 'typeorm';
import { Organization } from './organization.entity';
import { ExchangeRateType } from '../../contracts/exchange-rates/exchange-rates.contract';
import { TaxpayerType } from '../../markets';
import { numericTransformerWithDefault } from '../../common/database/numeric.transformer';
import type { FiscalEmissionMode, ReturnDispensationPolicy } from '../contracts/fiscal-emission-mode.contract';
import type { BudgetControlMode } from '../../contracts/accounting/budget-control.contract';

@Index('ux_organization_settings_organization_id', ['organizationId'], { unique: true })
// Declared here as well as in the migration, so the schema-drift check sees it.
@Check('CK_organization_settings_fiscal_emission_mode', `"fiscal_emission_mode" IN ('BOTH', 'ELECTRONIC', 'TRADITIONAL')`)
@Check('CK_organization_settings_return_dispensations', `"return_dispensations" IN ('APPLY', 'IGNORE')`)
@Check('CHK_organization_settings_po_receipt_over_tolerance', '"po_receipt_over_tolerance_bps" BETWEEN 0 AND 5000')
@Check('CHK_organization_settings_base_currency', `"base_currency" ~ '^[A-Z]{3}$'`)
@Check('CHK_organization_settings_budget_control_mode', `"budget_control_mode" IN ('block', 'warn', 'none')`)
@Check('CHK_organization_settings_budget_tolerance', '"budget_tolerance_bps" BETWEEN 0 AND 5000')
@Check('CHK_organization_settings_max_future_posting_days', '"max_future_posting_days" BETWEEN 0 AND 366')
@Check('CHK_organization_settings_pos_cash_variance_threshold', '"pos_cash_variance_approval_threshold" IS NULL OR "pos_cash_variance_approval_threshold" >= 0')
@Check('CHK_organization_settings_pos_cashier_discount_limit', '"pos_cashier_discount_limit_bps" BETWEEN 0 AND 10000')
@Check(
  'CHK_organization_settings_inflation_adjustment_policy',
  `"inflation_adjustment_policy" IN ('NONE', 'YEAR_END', 'EVERY_PERIOD')`,
)
@Check(
  'CHK_organization_settings_depreciation_convention',
  `"default_depreciation_convention" IN ('FULL_MONTH', 'NEXT_MONTH', 'MID_MONTH', 'DAILY')`,
)
@Check(
  'CHK_organization_settings_reminder_days',
  `cardinality("collections_reminder_days") BETWEEN 1 AND ${REMINDER_STEPS_MAX} AND ${REMINDER_DAY_MIN} <= ALL ("collections_reminder_days") AND ${REMINDER_DAY_MAX} >= ALL ("collections_reminder_days")`,
)
@Entity({ name: 'organization_settings' })
export class OrganizationSettings {
  constructor(partial?: Partial<OrganizationSettings>) {
    if (partial) Object.assign(this, partial);
  }


  @PrimaryGeneratedColumn('uuid')
  id!: string;


  @OneToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization!: Organization;


  @RelationId((s: OrganizationSettings) => s.organization)
  @Column({ name: 'organization_id' })
  organizationId!: string;





  /**
   * No column default: provisioning writes the market's currency (`baseCurrencyOf`), and a row
   * written without one is refused rather than kept in dollars.
   */
  @Column({ name: 'base_currency', length: 3 })
  baseCurrency!: string;

  /**
   * The default credit period, in days, for a customer who has none of their own.
   *
   * Zero — due on receipt — is the safe default rather than a guess at thirty: a tenant that sells
   * on credit sets this once, and one that does not is not told its invoices are overdue tomorrow
   * because the product assumed terms nobody agreed to.
   */
  @Column({ name: 'default_payment_term_days', type: 'int', default: 0 })
  defaultPaymentTermDays!: number;

  /**
   * Which comprobantes the company issues where the market has two kinds — in the Dominican
   * Republic, traditional NCF (serie B, numbered from an authorised range and printed) and e-CF
   * (serie E, signed with a certificate and sent to the DGII).
   *
   * `BOTH` is the default because it asks nothing of the company: it issues whatever it holds a
   * live range for, electronic first when it can sign. `ELECTRONIC` and `TRADITIONAL` restrict it,
   * for a company that must not issue the other kind. Before this the product required a signing
   * certificate of every Dominican company, even one with only B ranges.
   */
  @Column({ name: 'fiscal_emission_mode', type: 'varchar', length: 16, default: 'BOTH' })
  fiscalEmissionMode!: FiscalEmissionMode;

  /**
   * Whether the company takes the dispensations its authority grants from a filing (R-19): `APPLY`
   * (the default) or `IGNORE`, every filing owed. The Dominican 607 and 608 for a company that
   * issues only e-CF rest on the DGII's official answers rather than on a norma general's words; a
   * company that files them anyway, or is asked to, says so here. Migration
   * `ReturnDispensationPolicy1790131700000`.
   */
  @Column({ name: 'return_dispensations', type: 'varchar', length: 16, default: 'APPLY' })
  returnDispensations!: ReturnDispensationPolicy;

  /**
   * Which published rate this tenant keeps its books at.
   *
   * A currency pair does not have *a* rate on a day. Colombia's TRM, Mexico's DOF FIX and the
   * Dominican Republic's DGII rate are each the mandatory accounting rate in their jurisdiction,
   * and each differs from the interbank mid a market data provider quotes. Every rate the product
   * stored was a market mid, used as though it were the official one; a tenant obliged to book at
   * the authority's rate had no way to say so.
   */
  @Column({
    name: 'exchange_rate_type',
    type: 'enum',
    enum: ExchangeRateType,
    default: ExchangeRateType.OFFICIAL,
  })
  exchangeRateType!: ExchangeRateType;





  @Column({ name: 'default_inventory_id', type: 'uuid', nullable: true })
  defaultInventoryId: string | null = null;





  @Column({ name: 'default_accounts_receivable_id', type: 'uuid', nullable: true })
  defaultAccountsReceivableId: string | null = null;

  @Column({ name: 'default_accounts_payable_id', type: 'uuid', nullable: true })
  defaultAccountsPayableId: string | null = null;

  @Column({ name: 'default_sales_revenue_id', type: 'uuid', nullable: true })
  defaultSalesRevenueId: string | null = null;

  @Column({ name: 'default_sales_tax_id', type: 'uuid', nullable: true })
  defaultSalesTaxId: string | null = null;

  /**
   * Excise duty charged on sales (ISC, IEPS, ICE) — a liability distinct from the consumption tax.
   *
   * `computeDocument` has always returned `excise`, and the invoice stored it nowhere: it was
   * inside `total` and in no account, so the sales entry was out of balance by the excise on every
   * document subject to one, and the posting was refused with a message about arithmetic.
   */
  @Column({ name: 'default_excise_tax_payable_id', type: 'uuid', nullable: true })
  defaultExciseTaxPayableId: string | null = null;

  /**
   * The tenant's own fiscal classification, as the seller.
   *
   * Withholding depends on both parties, and assuming the seller is a company is wrong for a large
   * part of this product's market: a *negocio de único dueño* in the Dominican Republic, a
   * *persona natural con RUC* in Peru or Ecuador, a *monotributista* in Argentina is a natural
   * person for withholding purposes, and their corporate customers withhold from them at rates
   * that do not apply between companies — in the Dominican case 100 % of the ITBIS rather than
   * nothing. Assuming COMPANY would silently under-withhold on every one of their invoices.
   *
   * Null means unstated, and the resolver then treats the tenant as a company, which is the
   * classification of every tenant that holds a fiscal document range in its own corporate name.
   */
  @Column({ name: 'taxpayer_type', type: 'varchar', length: 24, nullable: true })
  taxpayerType?: TaxpayerType | null;

  /**
   * The relation behind the column above, declared only so the foreign key is part of the model.
   *
   * The other `default_*_id` columns carry no constraint, and a settings row pointing at an
   * account somebody has since deleted is exactly how a posting fails at 2 a.m. with a message
   * about a missing account. This one is constrained — `ON DELETE SET NULL`, so removing the
   * account clears the setting rather than blocking the delete — and TypeORM has to know about it
   * or the schema-drift check proposes dropping it on every run.
   */
  @ManyToOne('Account', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'default_excise_tax_payable_id',
    foreignKeyConstraintName: 'FK_organization_settings_excise_tax_payable',
  })
  defaultExciseTaxPayable?: unknown;

  /** VAT/ITBIS borne on purchases — the recoverable side of the tax return. */
  @Column({ name: 'default_purchase_tax_id', type: 'uuid', nullable: true })
  defaultPurchaseTaxId: string | null = null;

  @Column({ name: 'default_service_revenue_id', type: 'uuid', nullable: true })
  defaultServiceRevenueId: string | null = null;

  /**
   * Cost of goods sold. A sale posts revenue AND the cost of what left the warehouse; without this
   * account the margin never reaches the income statement and inventory drifts from the ledger.
   */
  @Column({ name: 'default_cost_of_goods_sold_id', type: 'uuid', nullable: true })
  defaultCostOfGoodsSoldId: string | null = null;

  /** Contra-revenue account for commercial discounts granted on a sales document. */
  @Column({ name: 'default_sales_discounts_id', type: 'uuid', nullable: true })
  defaultSalesDiscountsId: string | null = null;

  /**
   * Legally mandated service charge (propina legal, 10 % in the Dominican Republic). It is
   * collected on behalf of staff and is never revenue, so it posts to a liability.
   */
  @Column({ name: 'default_service_charge_payable_id', type: 'uuid', nullable: true })
  defaultServiceChargePayableId: string | null = null;

  /** Tax withheld from us by a customer, recoverable against our own return. */
  @Column({ name: 'default_tax_withheld_receivable_id', type: 'uuid', nullable: true })
  defaultTaxWithheldReceivableId: string | null = null;

  /** Tax we withhold from a third party and must remit. */
  @Column({ name: 'default_tax_withheld_payable_id', type: 'uuid', nullable: true })
  defaultTaxWithheldPayableId: string | null = null;

  @Column({ name: 'default_cash_id', type: 'uuid', nullable: true })
  defaultCashId: string | null = null;

  @Column({ name: 'default_bank_id', type: 'uuid', nullable: true })
  defaultBankId: string | null = null;

  @Column({ name: 'default_retained_earnings_account_id', type: 'uuid', nullable: true })
  defaultRetainedEarningsAccountId: string | null = null;

  /**
   * Where a collection with nothing applied to it is held.
   *
   * A liability, not a negative receivable: see `AccountRole.CUSTOMER_ADVANCES`. Crediting the
   * receivable control account instead drove it below zero and broke the ageing report's own
   * reconciliation by exactly the amount held in advance.
   */
  @Column({ name: 'default_customer_advances_account_id', type: 'uuid', nullable: true })
  defaultCustomerAdvancesAccountId: string | null = null;

  /**
   * Goods received not invoiced — see `AccountRole.GOODS_RECEIVED_NOT_INVOICED`.
   *
   * A purchase-order receipt debits inventory and credits this; the supplier's invoice for those
   * goods debits this and credits payables. Without it, receiving goods could not touch the ledger
   * at all without booking the purchase twice (QA C-07).
   */
  @Column({ name: 'default_goods_received_not_invoiced_account_id', type: 'uuid', nullable: true })
  defaultGoodsReceivedNotInvoicedAccountId: string | null = null;

  /**
   * The counterpart for balances that predate the books — opening stock above all.
   *
   * Deliberately NOT retained earnings: a stock count carried over from the previous system is not
   * a result this company earned, and posting it there misstates every equity figure after it.
   */
  @Column({ name: 'default_opening_balance_equity_account_id', type: 'uuid', nullable: true })
  defaultOpeningBalanceEquityAccountId: string | null = null;

  /**
   * Where a stock movement that is neither a purchase nor a sale is recognised.
   *
   * See `AccountRole.INVENTORY_ADJUSTMENT`. Editing a product's on-hand quantity used to move a
   * real asset with no counterpart at all, so the balance sheet and the warehouse simply disagreed.
   */
  @Column({ name: 'default_inventory_adjustment_account_id', type: 'uuid', nullable: true })
  defaultInventoryAdjustmentAccountId: string | null = null;

  /**
   * Where a till's cash over or short is recognised when its shift is cashed up
   * (`AccountRole.CASH_OVER_SHORT`, audit 2026-11-07 INV-03).
   */
  @Column({ name: 'default_cash_over_short_account_id', type: 'uuid', nullable: true })
  defaultCashOverShortAccountId: string | null = null;

  /** Constrained like the excise account's: removing the account clears the setting. */
  @ManyToOne('Account', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'default_cash_over_short_account_id',
    foreignKeyConstraintName: 'FK_organization_settings_cash_over_short',
  })
  defaultCashOverShortAccount?: unknown;

  /**
   * The largest cash over or short, in whole units of the base currency, a cashier may close a
   * shift with; a larger one is closed by a supervisor (`pos:manage_shifts`). Null: any difference
   * the cashier explains. The column CHECK keeps it non-negative.
   */
  @Column({ name: 'pos_cash_variance_approval_threshold', type: 'integer', nullable: true })
  posCashVarianceApprovalThreshold: number | null = null;

  /**
   * The largest discount a cashier grants on a till line, in basis points of the line's amount
   * before it (1000 = 10 %); a larger one is a supervisor's (`pos:manage_shifts`) (audit
   * 2026-11-07, INV-04). 0, the default: every discount is a supervisor's until the company says
   * otherwise. Integer, like the purchasing tolerances; the column CHECK bounds it to 0–10000.
   */
  @Column({ name: 'pos_cashier_discount_limit_bps', type: 'int', default: 0 })
  posCashierDiscountLimitBps!: number;

  /**
   * Whether the till's drawer is counted note by note and coin by coin, at opening and at closing
   * (doc 15, V5). False, the default: a total is enough, and a cashier may still count by
   * denomination. A currency with no list of denominations is counted by its total whatever this says.
   */
  @Column({ name: 'pos_require_cash_count_by_denomination', type: 'boolean', default: false })
  posRequireCashCountByDenomination!: boolean;

  /** Exchange differences realised on settlement (`AccountRole.FOREX_GAIN_LOSS`). */
  @Column({ name: 'default_forex_gain_loss_account_id', type: 'uuid', nullable: true })
  defaultForexGainLossAccountId: string | null = null;

  /**
   * Where the period-end revaluation posts the unrealised differences
   * (`AccountRole.UNREALIZED_FOREX_GAIN_LOSS`). Empty: it posts to the realised account above, as
   * every company provisioned before the two were separated does.
   */
  @Column({ name: 'default_unrealized_forex_gain_loss_account_id', type: 'uuid', nullable: true })
  defaultUnrealizedForexGainLossAccountId: string | null = null;

  /**
   * Where bank charges land.
   *
   * Distinct from the exchange-difference account on purpose. A wire fee is a cost of banking; if
   * it is netted into the forex account an accountant reading that line sees currency movement
   * where there was a charge, and the two never reconcile against the bank statement separately.
   */
  @Column({ name: 'default_bank_fees_account_id', type: 'uuid', nullable: true })
  defaultBankFeesAccountId: string | null = null;

  /**
   * See `AccountRole.GIVEAWAY_EXPENSE`: where a delivery free of charge charges the goods and the
   * consumption tax owed on them. A gratuitous invoice is refused while it is unset.
   */
  @Column({ name: 'default_giveaway_expense_account_id', type: 'uuid', nullable: true })
  defaultGiveawayExpenseAccountId: string | null = null;

  @Column({ name: 'default_depreciation_expense_account_id', type: 'uuid', nullable: true })
  defaultDepreciationExpenseAccountId: string | null = null;

  @Column({ name: 'default_accumulated_depreciation_account_id', type: 'uuid', nullable: true })
  defaultAccumulatedDepreciationAccountId: string | null = null;

  /**
   * How much of the month an asset enters service in, and of the month it leaves, is depreciated —
   * what a new asset follows unless it says otherwise (FINB-12; see `DEPRECIATION_CONVENTIONS`).
   * Every company starts at `FULL_MONTH`, what every asset followed before there was a choice.
   */
  @Column({ name: 'default_depreciation_convention', type: 'varchar', length: 20, default: 'FULL_MONTH' })
  defaultDepreciationConvention: DepreciationConvention = 'FULL_MONTH';

  @Column({ name: 'default_inflation_adjustment_account_id', type: 'uuid', nullable: true })
  defaultInflationAdjustmentAccountId: string | null = null;

  // ── Payroll ────────────────────────────────────────────────────────────────
  //
  // Derived from the chart's account roles at provisioning, like every default above. A payroll run
  // debits salary expense and the employer's own social cost, and credits a distinct liability for
  // each thing it owes to a different body — the net wage (to the employee), the pension and health
  // funds, the other statutory levies, and the income tax withheld — so each has its own account and
  // none is netted into another. The columns are named after the kind of fund (audit 2026-11-07,
  // LOC-02/JUR-01); each country's strategy maps its own institutions onto them.

  @Column({ name: 'default_salary_expense_account_id', type: 'uuid', nullable: true })
  defaultSalaryExpenseAccountId: string | null = null;

  @Column({ name: 'default_employer_contributions_expense_account_id', type: 'uuid', nullable: true })
  defaultEmployerContributionsExpenseAccountId: string | null = null;

  @Column({ name: 'default_payroll_net_payable_account_id', type: 'uuid', nullable: true })
  defaultPayrollNetPayableAccountId: string | null = null;

  @Column({ name: 'default_pension_contributions_payable_account_id', type: 'uuid', nullable: true })
  defaultPensionContributionsPayableAccountId: string | null = null;

  @Column({ name: 'default_health_contributions_payable_account_id', type: 'uuid', nullable: true })
  defaultHealthContributionsPayableAccountId: string | null = null;

  @Column({ name: 'default_other_payroll_contributions_payable_account_id', type: 'uuid', nullable: true })
  defaultOtherPayrollContributionsPayableAccountId: string | null = null;

  @Column({ name: 'default_payroll_tax_withholding_payable_account_id', type: 'uuid', nullable: true })
  defaultPayrollTaxWithholdingPayableAccountId: string | null = null;





  @Column({
    name: 'default_intercompany_receivable_id',
    type: 'uuid',
    nullable: true,
  })
  defaultIntercompanyReceivableAccountId: string | null = null;

  @Column({
    name: 'default_intercompany_payable_id',
    type: 'uuid',
    nullable: true,
  })
  defaultIntercompanyPayableAccountId: string | null = null;





  @Column({ name: 'fiscal_archive_after_years', type: 'int', default: 5 })
  fiscalArchiveAfterYears!: number;

  /**
   * How many days ahead of the company's today a posting may be dated (FIN-JE-02).
   *
   * There was no limit: an entry dated 2027-03-01, keyed on 2026-11-07, was posted — and opened the
   * whole 2027 fiscal year and its twelve periods to receive it — so a mistyped year did not just
   * misdate an entry, it changed the calendar. Never less than the end of the current period, so a
   * month-end accrual or depreciation can always be dated at the period's end.
   */
  @Column({ name: 'max_future_posting_days', type: 'int', default: 31 })
  maxFuturePostingDays!: number;

  /**
   * When the period close restates the books for inflation (IAS 29; audit 2026-11-07, FIN-AC-04):
   * never (`NONE`), at the close of each fiscal year's last period (`YEAR_END`) or at every close
   * (`EVERY_PERIOD`) — see `INFLATION_ADJUSTMENT_POLICIES`. A company of a market whose economy calls
   * for restated statements starts at that market's policy; any other at `NONE`.
   */
  @Column({ name: 'inflation_adjustment_policy', type: 'varchar', length: 16, default: 'NONE' })
  inflationAdjustmentPolicy!: InflationAdjustmentPolicy;

  /**
   * The general price index the restatement multiplies by (`AR-FACPCE`): one a market prescribes
   * (`PRICE_INDEX_SERIES`), in the currency the books are kept in.
   */
  @Column({ name: 'inflation_index_series_code', type: 'varchar', length: 40, nullable: true })
  inflationIndexSeriesCode: string | null = null;

  // ── Outgoing mail identity ────────────────────────────────────────────────
  //
  // Documents sent to customers (an invoice and its PDF) left from the platform's address with the
  // platform's name and no Reply-To, so a customer answering their invoice wrote to the software
  // vendor instead of the company that billed them. The message still leaves from the platform's
  // authenticated domain — that is what SPF and DKIM vouch for, and what keeps it out of spam —
  // but it carries the company's name, and replies go to the company.

  /** The name the recipient sees as sender. Null: the company's commercial or legal name. */
  @Column({ name: 'mail_sender_name', type: 'varchar', length: 100, nullable: true })
  mailSenderName: string | null = null;

  /** Where replies go. Null: the company's e-mail on file. */
  @Column({ name: 'mail_reply_to', type: 'varchar', length: 255, nullable: true })
  mailReplyTo: string | null = null;

  /** A blind copy of every document sent, for the company's own records. Null: none. */
  @Column({ name: 'mail_copy_to', type: 'varchar', length: 255, nullable: true })
  mailCopyTo: string | null = null;

  // ── Exchange-rate controls ────────────────────────────────────────────────
  //
  // A posting in foreign currency used to take whatever rate the request carried, checked only for
  // being positive. Anyone who could post an entry could therefore choose the rate it was booked
  // at, and an exchange gain or loss of any size could be manufactured by typing a different
  // number. These two settings are what let a tenant say how far a stated rate may sit from the
  // one on file, and how old a quote may be before it stops being usable.

  /**
   * How far a caller-supplied rate may deviate from the resolved one, as a fraction.
   *
   * A real bank fill differs from the published rate by a spread, so zero would be unusable in
   * practice; 2 % covers an ordinary spread and refuses a fabricated number. Set it to 0 to accept
   * only the rate on file.
   */
  @Column({
    name: 'fx_rate_tolerance',
    type: 'decimal',
    precision: 9,
    scale: 6,
    // Quoted: PostgreSQL stores a numeric default as the literal `0.02`, and an unquoted numeric
    // here makes TypeORM compare against `0.02` the number and see a difference that is not one.
    default: 0.02,
    transformer: numericTransformerWithDefault,
  })
  fxRateTolerance!: number;

  /**
   * How far a supplier's unit price may depart from the purchase order before the bill is held,
   * in basis points (200 = 2 %) (audit 2026-11-07, CMP-01). Integer on purpose: a fractional
   * numeric default reads as schema drift.
   */
  @Column({ name: 'ap_match_price_tolerance_bps', type: 'int', default: 200 })
  apMatchPriceToleranceBps!: number;

  /** How far a delivery may exceed the ordered quantity, in basis points (CMP-15). 0: never. */
  @Column({ name: 'po_receipt_over_tolerance_bps', type: 'int', default: 0 })
  poReceiptOverToleranceBps!: number;

  /**
   * What a posting past its budget line does (FINB-20): `block` refuses it, `warn` lets it through
   * and tells whoever looks after budgets, `none` only measures it. It was always a hard block, with
   * nothing to configure.
   */
  @Column({ name: 'budget_control_mode', type: 'varchar', length: 5, default: 'block' })
  budgetControlMode!: BudgetControlMode;

  /** How far past its line a posting may go before the control acts, in basis points. 0: not at all. */
  @Column({ name: 'budget_tolerance_bps', type: 'int', default: 0 })
  budgetToleranceBps!: number;

  /**
   * Whether payment reminders go out on their own, on `collectionsReminderDays` (TES-13).
   *
   * Off until the company turns it on: e-mail to its customers is the company's decision, not a
   * default the product makes for it.
   */
  @Column({ name: 'collections_automatic_reminders', type: 'boolean', default: false })
  collectionsAutomaticReminders!: boolean;

  /** The days, from an invoice's due date, a reminder goes out on (`reminder-schedule.contract`). */
  @Column({ name: 'collections_reminder_days', type: 'int', array: true, default: `{${DEFAULT_REMINDER_DAYS.join(',')}}` })
  collectionsReminderDays!: number[];

  /**
   * How stale a quote may be, in days, before a posting that would use it is refused.
   *
   * The lookup takes the newest quote at or before the posting date, which is right, and said
   * nothing about how old that was: a rate six months out of date converted as confidently as this
   * morning's. Ten days spans a long holiday weekend plus a missed refresh; beyond that the figure
   * is a guess.
   */
  @Column({ name: 'fx_rate_max_age_days', type: 'int', default: 10 })
  fxRateMaxAgeDays!: number;

  /**
   * The company's look: accent colour, typeface, corner radius. One per company, read by every
   * member's browser when it opens the company.
   *
   * It used to live only in the `localStorage` of whoever set it, so the brand an administrator
   * chose was seen by that administrator, on that browser — and «Save changes» saved nothing.
   */
  @Column({ type: 'jsonb', nullable: true })
  branding: { accentColor?: string; fontFamily?: string; borderRadius?: number } | null = null;

  /**
   * How the company writes dates, numbers and times for everyone (`RegionalFormat`): the order of
   * a date, the decimal mark, the clock, the first day of the week. Each field absent is
   * «automatic», decided by the reader's language in the company's country — which was the only
   * answer there was. A member may override any field for themselves (`users.regional_format`).
   */
  @Column({ name: 'regional_format', type: 'jsonb', nullable: true })
  regionalFormat: RegionalFormat | null = null;

  /**
   * Whether every member of this organization must hold a second factor.
   *
   * `user_security.is_two_factor_enabled` is a per-person choice, and until now it was the ONLY
   * lever: a tenant could not require MFA of its own staff. For a product that holds payroll,
   * treasury and the general ledger, "we would like everyone to turn it on" is not a control —
   * and it is the first thing any customer with a security questionnaire asks for.
   *
   * Enforcement is at sign-in: a member without a second factor is issued a session that carries
   * `mfaEnrolmentRequired`, and `MfaEnrolmentGuard` refuses every route except the ones needed to
   * enrol and to sign out. Refusing the login outright would be a lockout, since enrolling
   * requires being signed in.
   *
   * Off by default: turning this on for an existing tenant interrupts everyone's next sign-in, so
   * it is a decision its administrator makes deliberately.
   */

  @Column({ name: 'require_mfa', type: 'boolean', default: false })
  requireMfa!: boolean;
}
