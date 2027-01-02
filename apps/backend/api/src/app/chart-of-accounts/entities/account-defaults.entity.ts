import { Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';
import { Account } from './account.entity';

/**
 * The accounts each subledger posts to when nothing more specific says otherwise — the company's
 * default receivable, revenue, tax, cash, payroll… accounts (ARQ-03, ADR-0040).
 *
 * They belong to the chart of accounts, not to Identity: they lived in `organization_settings`
 * beside the MFA policy and the brand colour, and every posting module depended on Identity to
 * learn its own account. Here they sit next to the chart they point into, and the single reader is
 * the account determination (`account-determination.contract.ts`): the column a person set, else
 * the account the chart tags with the role.
 *
 * Every column is a foreign key to `accounts` with `ON DELETE SET NULL` and a same-tenant guard:
 * a default can no longer point at an account that does not exist, or at another company's. Before
 * this only the excise account was constrained, and a stale id surfaced as a failed posting.
 */
@Entity({ name: 'account_defaults' })
export class AccountDefaults extends DomainSettingsEntity {
  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: a domain holds a company id without depending on Identity.
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_account_defaults_organization' })
  organization?: unknown;


  @Column({ name: 'default_inventory_id', type: 'uuid', nullable: true })
  defaultInventoryId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_inventory_id', foreignKeyConstraintName: 'FK_account_defaults_inventory' })
  defaultInventory?: Account | null;

  @Column({ name: 'default_accounts_receivable_id', type: 'uuid', nullable: true })
  defaultAccountsReceivableId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_accounts_receivable_id', foreignKeyConstraintName: 'FK_account_defaults_accounts_receivable' })
  defaultAccountsReceivable?: Account | null;

  @Column({ name: 'default_accounts_payable_id', type: 'uuid', nullable: true })
  defaultAccountsPayableId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_accounts_payable_id', foreignKeyConstraintName: 'FK_account_defaults_accounts_payable' })
  defaultAccountsPayable?: Account | null;

  @Column({ name: 'default_sales_revenue_id', type: 'uuid', nullable: true })
  defaultSalesRevenueId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_sales_revenue_id', foreignKeyConstraintName: 'FK_account_defaults_sales_revenue' })
  defaultSalesRevenue?: Account | null;

  @Column({ name: 'default_sales_tax_id', type: 'uuid', nullable: true })
  defaultSalesTaxId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_sales_tax_id', foreignKeyConstraintName: 'FK_account_defaults_sales_tax' })
  defaultSalesTax?: Account | null;

  /**
   * Excise duty charged on sales (ISC, IEPS, ICE) — a liability distinct from the consumption tax.
   *
   * `computeDocument` has always returned `excise`, and the invoice stored it nowhere: it was
   * inside `total` and in no account, so the sales entry was out of balance by the excise on every
   * document subject to one, and the posting was refused with a message about arithmetic.
   */
  @Column({ name: 'default_excise_tax_payable_id', type: 'uuid', nullable: true })
  defaultExciseTaxPayableId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_excise_tax_payable_id', foreignKeyConstraintName: 'FK_account_defaults_excise_tax_payable' })
  defaultExciseTaxPayable?: Account | null;

  /** VAT/ITBIS borne on purchases — the recoverable side of the tax return. */
  @Column({ name: 'default_purchase_tax_id', type: 'uuid', nullable: true })
  defaultPurchaseTaxId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_purchase_tax_id', foreignKeyConstraintName: 'FK_account_defaults_purchase_tax' })
  defaultPurchaseTax?: Account | null;

  @Column({ name: 'default_service_revenue_id', type: 'uuid', nullable: true })
  defaultServiceRevenueId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_service_revenue_id', foreignKeyConstraintName: 'FK_account_defaults_service_revenue' })
  defaultServiceRevenue?: Account | null;

  /**
   * Cost of goods sold. A sale posts revenue AND the cost of what left the warehouse; without this
   * account the margin never reaches the income statement and inventory drifts from the ledger.
   */
  @Column({ name: 'default_cost_of_goods_sold_id', type: 'uuid', nullable: true })
  defaultCostOfGoodsSoldId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_cost_of_goods_sold_id', foreignKeyConstraintName: 'FK_account_defaults_cost_of_goods_sold' })
  defaultCostOfGoodsSold?: Account | null;

  /** Contra-revenue account for commercial discounts granted on a sales document. */
  @Column({ name: 'default_sales_discounts_id', type: 'uuid', nullable: true })
  defaultSalesDiscountsId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_sales_discounts_id', foreignKeyConstraintName: 'FK_account_defaults_sales_discounts' })
  defaultSalesDiscounts?: Account | null;

  /**
   * See `AccountRole.GIVEAWAY_EXPENSE`: where a delivery free of charge charges the goods and the
   * consumption tax owed on them. A gratuitous invoice is refused while it is unset.
   */
  @Column({ name: 'default_giveaway_expense_account_id', type: 'uuid', nullable: true })
  defaultGiveawayExpenseAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_giveaway_expense_account_id', foreignKeyConstraintName: 'FK_account_defaults_giveaway_expense' })
  defaultGiveawayExpenseAccount?: Account | null;

  /**
   * Legally mandated service charge (propina legal, 10 % in the Dominican Republic). It is
   * collected on behalf of staff and is never revenue, so it posts to a liability.
   */
  @Column({ name: 'default_service_charge_payable_id', type: 'uuid', nullable: true })
  defaultServiceChargePayableId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_service_charge_payable_id', foreignKeyConstraintName: 'FK_account_defaults_service_charge_payable' })
  defaultServiceChargePayable?: Account | null;

  /** Tax withheld from us by a customer, recoverable against our own return. */
  @Column({ name: 'default_tax_withheld_receivable_id', type: 'uuid', nullable: true })
  defaultTaxWithheldReceivableId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_tax_withheld_receivable_id', foreignKeyConstraintName: 'FK_account_defaults_tax_withheld_receivable' })
  defaultTaxWithheldReceivable?: Account | null;

  /** Tax we withhold from a third party and must remit. */
  @Column({ name: 'default_tax_withheld_payable_id', type: 'uuid', nullable: true })
  defaultTaxWithheldPayableId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_tax_withheld_payable_id', foreignKeyConstraintName: 'FK_account_defaults_tax_withheld_payable' })
  defaultTaxWithheldPayable?: Account | null;

  @Column({ name: 'default_cash_id', type: 'uuid', nullable: true })
  defaultCashId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_cash_id', foreignKeyConstraintName: 'FK_account_defaults_cash' })
  defaultCash?: Account | null;

  @Column({ name: 'default_bank_id', type: 'uuid', nullable: true })
  defaultBankId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_bank_id', foreignKeyConstraintName: 'FK_account_defaults_bank' })
  defaultBank?: Account | null;

  @Column({ name: 'default_retained_earnings_account_id', type: 'uuid', nullable: true })
  defaultRetainedEarningsAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_retained_earnings_account_id', foreignKeyConstraintName: 'FK_account_defaults_retained_earnings' })
  defaultRetainedEarningsAccount?: Account | null;

  /**
   * Where a collection with nothing applied to it is held.
   *
   * A liability, not a negative receivable: see `AccountRole.CUSTOMER_ADVANCES`. Crediting the
   * receivable control account instead drove it below zero and broke the ageing report's own
   * reconciliation by exactly the amount held in advance.
   */
  @Column({ name: 'default_customer_advances_account_id', type: 'uuid', nullable: true })
  defaultCustomerAdvancesAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_customer_advances_account_id', foreignKeyConstraintName: 'FK_account_defaults_customer_advances' })
  defaultCustomerAdvancesAccount?: Account | null;

  /**
   * Goods received not invoiced — see `AccountRole.GOODS_RECEIVED_NOT_INVOICED`.
   *
   * A purchase-order receipt debits inventory and credits this; the supplier's invoice for those
   * goods debits this and credits payables. Without it, receiving goods could not touch the ledger
   * at all without booking the purchase twice (QA C-07).
   */
  @Column({ name: 'default_goods_received_not_invoiced_account_id', type: 'uuid', nullable: true })
  defaultGoodsReceivedNotInvoicedAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_goods_received_not_invoiced_account_id', foreignKeyConstraintName: 'FK_account_defaults_goods_received_not_invoiced' })
  defaultGoodsReceivedNotInvoicedAccount?: Account | null;

  /**
   * The counterpart for balances that predate the books — opening stock above all.
   *
   * Deliberately NOT retained earnings: a stock count carried over from the previous system is not
   * a result this company earned, and posting it there misstates every equity figure after it.
   */
  @Column({ name: 'default_opening_balance_equity_account_id', type: 'uuid', nullable: true })
  defaultOpeningBalanceEquityAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_opening_balance_equity_account_id', foreignKeyConstraintName: 'FK_account_defaults_opening_balance_equity' })
  defaultOpeningBalanceEquityAccount?: Account | null;

  /**
   * Where a stock movement that is neither a purchase nor a sale is recognised.
   *
   * See `AccountRole.INVENTORY_ADJUSTMENT`. Editing a product's on-hand quantity used to move a
   * real asset with no counterpart at all, so the balance sheet and the warehouse simply disagreed.
   */
  @Column({ name: 'default_inventory_adjustment_account_id', type: 'uuid', nullable: true })
  defaultInventoryAdjustmentAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_inventory_adjustment_account_id', foreignKeyConstraintName: 'FK_account_defaults_inventory_adjustment' })
  defaultInventoryAdjustmentAccount?: Account | null;

  /** Exchange differences realised on settlement (`AccountRole.FOREX_GAIN_LOSS`). */
  @Column({ name: 'default_forex_gain_loss_account_id', type: 'uuid', nullable: true })
  defaultForexGainLossAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_forex_gain_loss_account_id', foreignKeyConstraintName: 'FK_account_defaults_forex_gain_loss' })
  defaultForexGainLossAccount?: Account | null;

  /**
   * Where the period-end revaluation posts the unrealised differences
   * (`AccountRole.UNREALIZED_FOREX_GAIN_LOSS`). Empty: it posts to the realised account above, as
   * every company provisioned before the two were separated does.
   */
  @Column({ name: 'default_unrealized_forex_gain_loss_account_id', type: 'uuid', nullable: true })
  defaultUnrealizedForexGainLossAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_unrealized_forex_gain_loss_account_id', foreignKeyConstraintName: 'FK_account_defaults_unrealized_forex_gain_loss' })
  defaultUnrealizedForexGainLossAccount?: Account | null;

  /**
   * Where bank charges land.
   *
   * Distinct from the exchange-difference account on purpose. A wire fee is a cost of banking; if
   * it is netted into the forex account an accountant reading that line sees currency movement
   * where there was a charge, and the two never reconcile against the bank statement separately.
   */
  @Column({ name: 'default_bank_fees_account_id', type: 'uuid', nullable: true })
  defaultBankFeesAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_bank_fees_account_id', foreignKeyConstraintName: 'FK_account_defaults_bank_fees' })
  defaultBankFeesAccount?: Account | null;

  @Column({ name: 'default_depreciation_expense_account_id', type: 'uuid', nullable: true })
  defaultDepreciationExpenseAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_depreciation_expense_account_id', foreignKeyConstraintName: 'FK_account_defaults_depreciation_expense' })
  defaultDepreciationExpenseAccount?: Account | null;

  @Column({ name: 'default_accumulated_depreciation_account_id', type: 'uuid', nullable: true })
  defaultAccumulatedDepreciationAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_accumulated_depreciation_account_id', foreignKeyConstraintName: 'FK_account_defaults_accumulated_depreciation' })
  defaultAccumulatedDepreciationAccount?: Account | null;

  @Column({ name: 'default_inflation_adjustment_account_id', type: 'uuid', nullable: true })
  defaultInflationAdjustmentAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_inflation_adjustment_account_id', foreignKeyConstraintName: 'FK_account_defaults_inflation_adjustment' })
  defaultInflationAdjustmentAccount?: Account | null;

  @Column({ name: 'default_salary_expense_account_id', type: 'uuid', nullable: true })
  defaultSalaryExpenseAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_salary_expense_account_id', foreignKeyConstraintName: 'FK_account_defaults_salary_expense' })
  defaultSalaryExpenseAccount?: Account | null;

  @Column({ name: 'default_employer_contributions_expense_account_id', type: 'uuid', nullable: true })
  defaultEmployerContributionsExpenseAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_employer_contributions_expense_account_id', foreignKeyConstraintName: 'FK_account_defaults_employer_contributions_expense' })
  defaultEmployerContributionsExpenseAccount?: Account | null;

  @Column({ name: 'default_payroll_net_payable_account_id', type: 'uuid', nullable: true })
  defaultPayrollNetPayableAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_payroll_net_payable_account_id', foreignKeyConstraintName: 'FK_account_defaults_payroll_net_payable' })
  defaultPayrollNetPayableAccount?: Account | null;

  @Column({ name: 'default_pension_contributions_payable_account_id', type: 'uuid', nullable: true })
  defaultPensionContributionsPayableAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_pension_contributions_payable_account_id', foreignKeyConstraintName: 'FK_account_defaults_pension_contributions_payable' })
  defaultPensionContributionsPayableAccount?: Account | null;

  @Column({ name: 'default_health_contributions_payable_account_id', type: 'uuid', nullable: true })
  defaultHealthContributionsPayableAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_health_contributions_payable_account_id', foreignKeyConstraintName: 'FK_account_defaults_health_contributions_payable' })
  defaultHealthContributionsPayableAccount?: Account | null;

  @Column({ name: 'default_other_payroll_contributions_payable_account_id', type: 'uuid', nullable: true })
  defaultOtherPayrollContributionsPayableAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_other_payroll_contributions_payable_account_id', foreignKeyConstraintName: 'FK_account_defaults_other_payroll_contributions_payable' })
  defaultOtherPayrollContributionsPayableAccount?: Account | null;

  @Column({ name: 'default_payroll_tax_withholding_payable_account_id', type: 'uuid', nullable: true })
  defaultPayrollTaxWithholdingPayableAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_payroll_tax_withholding_payable_account_id', foreignKeyConstraintName: 'FK_account_defaults_payroll_tax_withholding_payable' })
  defaultPayrollTaxWithholdingPayableAccount?: Account | null;

  @Column({ name: 'default_intercompany_receivable_id', type: 'uuid', nullable: true })
  defaultIntercompanyReceivableAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_intercompany_receivable_id', foreignKeyConstraintName: 'FK_account_defaults_intercompany_receivable' })
  defaultIntercompanyReceivableAccount?: Account | null;

  @Column({ name: 'default_intercompany_payable_id', type: 'uuid', nullable: true })
  defaultIntercompanyPayableAccountId: string | null = null;

  @ManyToOne(() => Account, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'default_intercompany_payable_id', foreignKeyConstraintName: 'FK_account_defaults_intercompany_payable' })
  defaultIntercompanyPayableAccount?: Account | null;
}
