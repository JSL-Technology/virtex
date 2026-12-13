/**
 * Shared vocabulary: configuration (a company's default accounts) and the chart of accounts both
 * speak it, so it lives in the platform contracts rather than inside either module.
 */
/**
 * The operational job an account does, independent of its name, its code and the language it was
 * created in.
 *
 * Every automatic posting in the product — a sale, a collection, a purchase, a depreciation run —
 * needs to reach a specific account, and until now the only ways to find one were its localized
 * name or a hardcoded code. Both break the moment a tenant renames an account, translates its
 * chart, or imports a statutory plan whose codes differ (Colombia's PUC writes `1305`, not `1130`).
 *
 * The role is stamped by the chart-of-accounts template at provisioning time and is unique per
 * organization, so `OrganizationSettings` is derived from it deterministically rather than guessed.
 * A tenant may re-point a role to a different account; what it cannot do is leave the product
 * without one and discover it at the moment of issuing an invoice.
 */
export enum AccountRole {
  CASH = 'CASH',
  BANK = 'BANK',
  ACCOUNTS_RECEIVABLE = 'ACCOUNTS_RECEIVABLE',
  DOUBTFUL_ALLOWANCE = 'DOUBTFUL_ALLOWANCE',
  INVENTORY = 'INVENTORY',
  /** VAT/ITBIS/IVA borne on purchases — the credit side of the tax return. */
  TAX_RECEIVABLE = 'TAX_RECEIVABLE',
  /** Tax withheld from us by our customers, recoverable against the return. */
  WITHHOLDING_RECEIVABLE = 'WITHHOLDING_RECEIVABLE',
  ACCOUNTS_PAYABLE = 'ACCOUNTS_PAYABLE',
  /**
   * Goods received not invoiced: credited by a purchase-order receipt as the stock arrives, debited
   * by the supplier's invoice for those goods. Perpetual inventory with the receipt and the bill
   * as separate events needs this bridge, or one of them books the goods twice.
   */
  GOODS_RECEIVED_NOT_INVOICED = 'GOODS_RECEIVED_NOT_INVOICED',
  /** VAT/ITBIS/IVA charged on sales — the debit side of the tax return. */
  TAX_PAYABLE = 'TAX_PAYABLE',
  /**
   * Excise duty charged on sales (ISC in the Dominican Republic, IEPS in Mexico, ICE in Ecuador).
   *
   * A separate liability from the consumption tax, and separately declarable: the tax engine
   * computed it per line, the invoice dropped it on the floor, and the ledger entry was then out of
   * balance by exactly the excise on any document that carried one.
   */
  EXCISE_TAX_PAYABLE = 'EXCISE_TAX_PAYABLE',
  /** Tax we withhold from third parties and must remit. */
  WITHHOLDING_PAYABLE = 'WITHHOLDING_PAYABLE',
  /** Legally mandated service charge (propina legal in DO/CR): collected for staff, never revenue. */
  SERVICE_CHARGE_PAYABLE = 'SERVICE_CHARGE_PAYABLE',
  /**
   * Money received from a customer that no document has been applied to yet.
   *
   * An advance is a LIABILITY — we owe goods or a refund — not a negative receivable. Crediting it
   * to `ACCOUNTS_RECEIVABLE` was arithmetically convenient and wrong twice over: it drove the
   * control account below zero (an asset cannot be negative on a balance sheet), and it broke the
   * one reconciliation the ageing report performs, because the subledger lists open invoices and
   * knows nothing about an advance that belongs to no invoice.
   */
  CUSTOMER_ADVANCES = 'CUSTOMER_ADVANCES',
  RETAINED_EARNINGS = 'RETAINED_EARNINGS',
  /**
   * The counterpart for balances that existed before the books did.
   *
   * Opening stock, an opening bank balance, a receivable carried over from the previous system:
   * each debits its asset and needs a credit somewhere. It cannot be retained earnings — that
   * would report a prior period's result as this one's — so it gets its own equity account, which
   * the accountant clears against capital or retained earnings once the opening balance sheet is
   * agreed. This is the same account QuickBooks calls "Opening Balance Equity" and Xero calls
   * "Historical Adjustment", for the same reason.
   */
  OPENING_BALANCE_EQUITY = 'OPENING_BALANCE_EQUITY',
  SALES_REVENUE = 'SALES_REVENUE',
  SERVICE_REVENUE = 'SERVICE_REVENUE',
  SALES_DISCOUNTS = 'SALES_DISCOUNTS',
  COST_OF_GOODS_SOLD = 'COST_OF_GOODS_SOLD',
  /**
   * Where a change in on-hand quantity that is not a purchase or a sale lands: a stock count that
   * disagrees with the books, breakage, theft, a correction to a miskeyed quantity.
   *
   * Without it, editing a product's stock moved a real asset with no counterpart anywhere, so the
   * inventory figure on the balance sheet and the quantity in the warehouse drifted apart with
   * nothing to explain the difference. Kept out of cost of goods sold on purpose: shrinkage is not
   * a cost of what was sold, and margin analysis that mixes the two is worthless.
   */
  INVENTORY_ADJUSTMENT = 'INVENTORY_ADJUSTMENT',
  /**
   * Where a till's cash over or short lands when its shift is cashed up: a drawer counted short
   * debits it, one counted over credits it, and the cash account follows the money actually in the
   * drawer (audit 2026-11-07, INV-03). A close used to record the difference and post nothing, so a
   * drawer 22 short left the cash account 22 above the cash. One account for both directions, as
   * «Faltantes y sobrantes de caja» is kept: they net over a period, and neither is a sale.
   */
  CASH_OVER_SHORT = 'CASH_OVER_SHORT',
  /**
   * What a delivery free of charge costs the company: the goods given away and the consumption tax
   * the law charges on a gratuitous transfer, which nobody else pays (audit 2026-12-13, F-07).
   *
   * Not revenue at zero and not cost of goods sold: nothing was sold, and a margin that counted
   * samples and gifts as sales would understate every real one.
   */
  GIVEAWAY_EXPENSE = 'GIVEAWAY_EXPENSE',
  ACCUMULATED_DEPRECIATION = 'ACCUMULATED_DEPRECIATION',
  DEPRECIATION_EXPENSE = 'DEPRECIATION_EXPENSE',
  /** Exchange differences realised when a foreign-currency document is settled. */
  FOREX_GAIN_LOSS = 'FOREX_GAIN_LOSS',
  /**
   * Exchange differences not yet realised: the period-end revaluation of monetary balances (IAS
   * 21.23(a)). Kept apart from the realised ones, as SAP, Dynamics 365 and NetSuite keep them: they
   * reverse as rates move, some jurisdictions tax them differently, and a reader of the statements
   * needs to know which part of the result was cash.
   */
  UNREALIZED_FOREX_GAIN_LOSS = 'UNREALIZED_FOREX_GAIN_LOSS',
  INFLATION_ADJUSTMENT = 'INFLATION_ADJUSTMENT',

  // ── Payroll ─────────────────────────────────────────────────────────────────
  //
  // A payroll run debits salary expense and the employer's own social-security cost, and credits a
  // liability for each thing it owes to someone other than the employee: the net wage, each social
  // fund, and the income tax withheld. They are separate roles, not one "payroll payable", because
  // each is remitted to a different body on a different schedule and a ledger that nets them cannot
  // answer "how much do we owe the pension fund this month".
  //
  // The roles are named after the KIND of fund, not after one country's institution (audit
  // 2026-11-07, LOC-02): they were `AFP_PAYABLE`, `SFS_PAYABLE` and `INFOTEP_PAYABLE`, Dominican
  // names on roles every market's chart carries. Each country's strategy maps its own contributions
  // (AFP/SFS/SRL/INFOTEP in DO, IMSS/SAR/INFONAVIT in MX) onto these three buckets, and the account
  // NAME, not the role, carries the institution. Migration 1789470000000 renamed existing rows.

  /** Gross remuneration expense — the debit side of every payroll run. */
  SALARY_EXPENSE = 'SALARY_EXPENSE',
  /** The employer's own statutory contributions, an expense distinct from the wage. */
  EMPLOYER_CONTRIBUTIONS_EXPENSE = 'EMPLOYER_CONTRIBUTIONS_EXPENSE',
  /** Net wages owed to employees until the payment run settles them. */
  PAYROLL_NET_PAYABLE = 'PAYROLL_NET_PAYABLE',
  /** Pension contributions — employee share withheld plus employer share — owed to the pension system. */
  PENSION_CONTRIBUTIONS_PAYABLE = 'PENSION_CONTRIBUTIONS_PAYABLE',
  /** Health contributions — employee share withheld plus employer share — owed to the health system. */
  HEALTH_CONTRIBUTIONS_PAYABLE = 'HEALTH_CONTRIBUTIONS_PAYABLE',
  /** Every other statutory payroll contribution (labour risk, training, housing levies). */
  OTHER_PAYROLL_CONTRIBUTIONS_PAYABLE = 'OTHER_PAYROLL_CONTRIBUTIONS_PAYABLE',
  /** Income tax withheld from salaries, owed to the tax authority. */
  PAYROLL_TAX_WITHHOLDING_PAYABLE = 'PAYROLL_TAX_WITHHOLDING_PAYABLE',
}
