import type { CapabilityCoverage } from './coverage';
import type { TaxpayerKindValue } from './identity';
import type { WithholdingPartyType } from './taxes';

/**
 * The periodic returns a market's authority requires, and how the product helps file them.
 *
 * ## Why a market builds its own returns
 *
 * A return is the least portable thing an authority publishes: the DGII's 606 has twenty-three
 * pipe-delimited boxes in a fixed order, the SAT's balanza is an XSD-validated XML of accounts with
 * its own grouping codes, and no two agree on what a period even is. The product cannot have a
 * generic generator; what it can have is a generic ENGINE — one that knows how to assemble a
 * period's facts and nothing about any authority — and a generator per market that turns those
 * facts into its authority's file.
 *
 * So: the core owns `ReturnDataset` (what happened in the period, as plain data) and each market
 * owns its `MarketReturnFiling[]` (what its authority receives, and how). The Dominican returns
 * used to live in the sales module reading `Repository<Invoice>` directly, which is why a Mexican
 * tenant could ask for a 607 and why adding Peru's or Chile's returns meant editing that module
 * (docs/ARQUITECTURA_MERCADOS.md, fase 5).
 */

/** A report a tenant can prepare its returns with, where the product generates no file for them. */
export interface ReturnPreparationReport {
  /** Catalogue key of the report's name. */
  labelKey: string;
  /** Absolute application route (pages mount in tabs, so links must be absolute). */
  route: string;
}

/** The period a return covers, in the filer's own fiscal time zone. */
export interface ReturnPeriod {
  /** Four digits. */
  year: number;
  /** 1–12. */
  month: number;
  /** First day of the period, `YYYY-MM-DD`. */
  from: string;
  /** Last day of the period, `YYYY-MM-DD`. */
  to: string;
  /**
   * How many months the period spans, ending in `month`: 12 for an annual filing, whose `year` and
   * `month` then name the month the fiscal year closed. Absent: one month.
   */
  months?: number;
}

/** Who is filing, as every return states it. */
export interface ReturnFiler {
  /** Digits and letters as recorded; a market writes it in the form its authority reads. */
  taxId: string;
  legalName: string;
  /** ISO 3166-1 alpha-2 of the market whose authority receives the filing. */
  country: string;
  /**
   * A juridical or a natural person, as the company declared it with its number
   * (`organizations.taxpayer_kind`, `CK_organizations_taxpayer_kind`). It says which document the
   * number is, and which returns are the company's: a market never reads it from the number's
   * length (L-8c).
   */
  taxpayerKind: TaxpayerKindValue | null;
  /**
   * What this market asked the company to declare about itself (`organizations.fiscal_profile`):
   * the Dominican «tipo de ingreso», a Mexican régimen fiscal, an Argentine condición de IVA.
   */
  fiscalProfile: Readonly<Record<string, string>>;
}

/**
 * How a document was settled, split across the methods the product records.
 *
 * Several returns ask for the amount per method rather than for a method: the Dominican 607 has a
 * column for each. A product that records one method per document puts the whole amount in that
 * column, and the others are zero — which is not the same as absent, because the record is
 * positional.
 */
export interface ReturnSettlement {
  cash: number;
  transfer: number;
  card: number;
  credit: number;
  giftCard: number;
  swap: number;
  other: number;
}

/**
 * One document the company ISSUED in the period, with every figure a return reports — in the books'
 * currency, at the rate the document was booked at, whatever currency it was issued in (QA-02).
 */
export interface ReturnSalesRecord {
  /** The number the authority gave it. Documents without one are not in the dataset. */
  fiscalNumber: string;
  /** Its type, as the market's own catalogue names it (`E31`, `B02`, `I`). */
  documentType: string | null;
  /** `YYYY-MM-DD`. */
  issueDate: string;
  /** Who it was issued to, as recorded on the document itself. */
  counterpartyTaxId: string | null;
  counterpartyName: string | null;
  /**
   * Which document `counterpartyTaxId` is, as the document froze it beside the number (QA-04): the
   * identity-document catalogue's code and the country that issued it (`XX` for a passport). Null
   * exactly when there is no number: every sales document stores the two together (L-8b), so no
   * generator reads a number by its shape.
   */
  counterpartyDocumentType: string | null;
  counterpartyDocumentCountry: string | null;
  /** The number of the document this one modifies, where it modifies one. */
  modifiedFiscalNumber: string | null;
  /** What was invoiced before tax, net of discounts. */
  netAmount: number;
  taxAmount: number;
  exciseAmount: number;
  otherTaxes: number;
  /** A legally tipped service charge, where the market has one. */
  serviceCharge: number;
  total: number;
  /** What the counterparty withheld when they paid, and the date of the latest such receipt. */
  taxWithheld: number;
  incomeTaxWithheld: number;
  withheldOn: string | null;
  settlement: ReturnSettlement;
  /**
   * Annulled: the number was assigned and then voided, which several authorities require to be
   * declared so the gap in the sequence is explained. A document a credit note reversed is NOT
   * annulled — it was a sale of its period and its note reports the reversal.
   */
  annulled: boolean;
  /** The authority's own code for why, where it was recorded with one. */
  annulmentCode: string | null;
  /** The words whoever voided it wrote, for a market that derives the code from them. */
  annulmentReason: string | null;
  /** Where it was issued: a document screen or a till. */
  origin: 'DOCUMENT' | 'TILL';
  /**
   * Where it stands with the authority that receives it electronically (QA-14), so a return can
   * tell what the authority already holds from what it has yet to accept. A document the authority
   * rejected is not in the dataset at all: it is not valid.
   */
  authority: ReturnAuthorityStanding;
  /**
   * A note whose modified document the authority rejected (QA-03). That document is in no return,
   * so the note has nothing there to modify: a return that subtracted it would subtract a sale it
   * never declared. Kept in the dataset, flagged, so a generator can leave it out AND say so. False
   * on anything that is not such a note.
   */
  modifiesRejectedDocument?: boolean;
  /**
   * What the document declared to its authority beyond its figures, frozen when it was issued
   * (`FiscalFieldSpec.documentLevel`): the Dominican `tipoIngreso`. A return reads it from here,
   * never from the company's profile as it stands when the return is generated (audit 2026-12-13,
   * F-06). Empty where the market asks nothing of a document.
   */
  fiscalAttributes: Readonly<Record<string, string>>;
  /**
   * Its lines as the tax engine stored them, for a return that splits the period's sales by rate,
   * by treatment or between goods and services (the Dominican IT-1). Absent where the origin keeps
   * no lines; a generator that needs them refuses rather than infer a split from the totals.
   */
  lines?: readonly ReturnSalesLine[];
  /**
   * A credit note issued after the market's window to give back the tax
   * (`MarketTaxes.creditNoteTaxRefundWindowDays`): it refunds the price only, and the tax of the
   * sale it credits stays declared. False on anything that is not such a note.
   */
  lateCreditNote?: boolean;
}

/**
 * A sales document's standing with the authority that receives it electronically:
 *
 *  - `ACCEPTED`: accepted, with or without observations.
 *  - `AWAITING_VERDICT`: the authority holds it, or may hold it, and has not answered yet.
 *  - `NOT_RECEIVED`: issued and never received: waiting to be sent, in contingency, or stopped by an
 *    error on the issuer's side.
 *  - `NOT_ELECTRONIC`: transmitted to no one: a pre-printed comprobante, or a market without an
 *    electronic submission.
 */
export type ReturnAuthorityStanding = 'ACCEPTED' | 'AWAITING_VERDICT' | 'NOT_RECEIVED' | 'NOT_ELECTRONIC';

/** One line of an issued document, as the tax engine stored it. */
export interface ReturnSalesLine {
  /** `TAXED` at `rate`; `ZERO_RATED` with right to deduct (exports); `EXEMPT` without it. */
  treatment: 'TAXED' | 'ZERO_RATED' | 'EXEMPT';
  /** The rate as a fraction (0.18), zero unless taxed. */
  rate: number;
  /** What the tax was charged on: the line's amount net of its share of any document discount. */
  base: number;
  tax: number;
  /** A service, as opposed to a good. */
  service: boolean;
}

/**
 * What a customer withheld from the company when it paid: one receipt applied to one document, dated
 * by the receipt, because the withholding happens when the customer pays.
 */
export interface ReturnWithholdingSuffered {
  /**
   * Who withheld: the customer, as the document paid names it (`invoices.customer_*`, frozen when
   * it was issued), with the document their number is and the state that issued it.
   */
  payerTaxId: string | null;
  payerTaxIdType: string | null;
  payerTaxIdCountry: string | null;
  payerName: string | null;
  /** What kind of taxpayer the customer is recorded as: the State withholds on rules of its own. */
  payerType: WithholdingPartyType | null;
  /** The document paid, and when it was issued (`YYYY-MM-DD`). */
  fiscalNumber: string | null;
  issueDate: string;
  /** The receipt's date (`YYYY-MM-DD`): the date of the withholding. */
  withheldOn: string;
  incomeTaxWithheld: number;
  taxWithheld: number;
  /** How the customer paid. */
  method: 'TRANSFER' | 'CHECK' | 'CASH' | 'CARD' | 'OTHER';
  /** The transfer or cheque number, as recorded on the receipt. */
  reference: string | null;
  /** The bank the receipt was deposited at. */
  bankName: string | null;
}

/**
 * One document the company RECEIVED in the period, as its purchases return reports it — every
 * amount in the books' currency, at the rate the bill was booked at (QA-02).
 */
export interface ReturnPurchaseRecord {
  kind: 'bill' | 'credit_note';
  /** The product's own number for it, to name it in a refusal a person must act on. */
  reference: string;
  supplierName: string | null;
  supplierTaxId: string | null;
  /**
   * Which document `supplierTaxId` is (`RNC`, `CEDULA`, a foreign tax number), by the catalogue's
   * code, and the state that issued it: present exactly when the number is. The kind of
   * identifier is read here, never from the number's shape (L-8c).
   */
  supplierTaxIdType: string | null;
  supplierTaxIdCountry: string | null;
  /** ISO 3166-1 alpha-2 where the supplier is established; null when not recorded. */
  supplierCountry: string | null;
  fiscalNumber: string | null;
  /**
   * `fiscalNumber` is a document the company issued itself and its authority rejected: the purchase
   * happened and what was withheld is owed, but nothing valid backs it (QA-01).
   */
  withoutValidDocument: boolean;
  /**
   * The supplier's own number for the document that supports the purchase — its invoice, contract,
   * promissory note or receipt — as the bill records it. Not the comprobante (`fiscalNumber`): a
   * supplier abroad issues no NCF, and the DGII's 609 asks for this document (QA-22).
   */
  supplierDocumentNumber: string | null;
  /** The comprobante this one modifies: a credit note's bill. */
  modifiedFiscalNumber: string | null;
  date: string;
  paidOn: string | null;
  /**
   * What this market asked about the purchase, by the keys it declares
   * (`MarketPurchases.fiscalAttributes`): the kind of goods or services, the kind of withholding.
   */
  fiscalAttributes: Readonly<Record<string, string>>;
  /**
   * The withholding regimes the bill followed, by the codes of `MarketWithholding.regimes`; empty
   * where nothing was withheld, or where the withholding was stated as an exception.
   */
  withholdingRegimeCodes: readonly string[];
  /** The authority's code for how it was paid; null where the market publishes no catalogue. */
  paymentFiscalCode: string | null;
  servicesAmount: number;
  goodsAmount: number;
  taxAmount: number;
  taxWithheld: number;
  taxProportional: number;
  taxToCost: number;
  incomeTaxWithheld: number;
  exciseAmount: number;
  otherTaxes: number;
  serviceCharge: number;
  total: number;
}

/** One account of the chart, with the period's movement, as a bookkeeping return reports it. */
export interface ReturnAccountRecord {
  code: string;
  /** The account's name in the books' own language. */
  name: string;
  /** `DEBIT` when its increases are debits. */
  nature: 'DEBIT' | 'CREDIT';
  /**
   * The code this account is mapped onto in the authority's published grouping list, where the
   * market has one (the SAT's `CodAgrup`); null when the company has not mapped it.
   */
  groupingCode: string | null;
  /** Signed `debit − credit`, as the ledger stores it: a market writes it in its own sense. */
  openingBalance: number;
  debit: number;
  credit: number;
  closingBalance: number;
  /** What the account is, as the chart classifies it. Absent where a source does not say. */
  type?: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  /** Its group in the financial statements. */
  category?: ReturnAccountCategory;
  /** False for a heading that only totals its children: summing it would count them twice. */
  postable?: boolean;
  /**
   * Signed `debit − credit` of the period WITHOUT the year-end closing entries: what the account
   * earned or spent in the period even after the close moved its balance to retained earnings. An
   * income-statement filing reads this, never `debit − credit`, which a close brings to zero.
   */
  resultMovement?: number;
}

export type ReturnAccountCategory =
  | 'CURRENT_ASSET'
  | 'NON_CURRENT_ASSET'
  | 'CURRENT_LIABILITY'
  | 'NON_CURRENT_LIABILITY'
  | 'OWNERS_EQUITY'
  | 'RETAINED_EARNINGS'
  | 'OPERATING_REVENUE'
  | 'NON_OPERATING_REVENUE'
  | 'OPERATING_EXPENSE'
  | 'NON_OPERATING_EXPENSE'
  | 'COST_OF_GOODS_SOLD'
  | 'INCOME_TAX_EXPENSE';

/** One posted journal entry of the period, with its lines. */
export interface ReturnJournalRecord {
  /** The entry's own number: gap-free per journal and fiscal year, as the ledger allocates it. */
  number: string;
  /** `YYYY-MM-DD`. */
  date: string;
  description: string;
  lines: readonly ReturnJournalLine[];
}

export interface ReturnJournalLine {
  accountCode: string;
  accountName: string;
  description: string;
  debit: number;
  credit: number;
}

/** One employee's payslip of the period, as a social-security filing reports it. */
/** The worker's identity document: catalogue code (`CEDULA`, `PASSPORT`…), issuing country, number. */
export interface ReturnWorkerIdentity {
  readonly documentType: string | null;
  readonly documentCountry: string | null;
  readonly number: string;
}

/** Who the worker is, as an authority's file names them. Every field optional: not every source says. */
export interface ReturnWorker {
  readonly employeeId?: string;
  readonly identity?: ReturnWorkerIdentity | null;
  readonly givenNames?: string;
  readonly familyNames?: string;
  /** `YYYY-MM-DD`; null when not recorded or not ended. */
  readonly hiredOn?: string | null;
  readonly terminatedOn?: string | null;
}

export interface ReturnPayslipRecord extends ReturnWorker {
  employeeName: string;
  /** The identifier the country's social security assigned the worker, where it is recorded. */
  socialSecurityNumber: string | null;
  /** The base the statutory contributions were computed on. */
  contributoryBase: number;
  /** What each fund took, by the code this market's own engine gives the fund. */
  contributions: readonly { code: string; employeeAmount: number; employerAmount: number; appliedBase?: number }[];
  /** What the payslip paid before deductions; absent from a source that does not say. */
  grossEarnings?: number;
  /** The base its income tax was computed on. */
  taxableBase?: number;
  /** The income tax withheld on it. */
  incomeTax?: number;
  /** The earnings the income tax applies to, before the contributions that reduce its base. */
  taxableEarnings?: number;
  /** A year-end bonus it paid (the Dominican regalía pascual). */
  yearEndBonus?: number;
}

/** Something the social-security authority must be told about an employee in the period. */
export interface ReturnEmployeeEventRecord extends ReturnWorker {
  kind: 'HIRE' | 'TERMINATION' | 'SALARY_CHANGE';
  employeeName: string;
  socialSecurityNumber: string | null;
  /** `YYYY-MM-DD`. */
  effectiveDate: string;
  /** The salary the change sets, with its currency; null on a hire or a termination. */
  salary: number | null;
  currencyCode: string | null;
}

/**
 * What happened in the period, as plain data, for a market's generator to read.
 *
 * Each part is asked for when it is read, so a filing pays only for what it declares: the 606 never
 * loads a journal entry and the balanza never loads an invoice. Implemented by the core
 * (`compliance/returns/`), which is the only side that knows where any of it is stored.
 */
export interface ReturnDataset {
  readonly filer: ReturnFiler;
  readonly period: ReturnPeriod;
  /** Every document issued in the period that carries a fiscal number, in date order. */
  sales(): Promise<readonly ReturnSalesRecord[]>;
  /** Every supplier comprobante received in the period, in date order. */
  purchases(): Promise<readonly ReturnPurchaseRecord[]>;
  /** The period's bills from suppliers established outside the filer's own country. */
  foreignPurchases(): Promise<readonly ReturnPurchaseRecord[]>;
  /** The chart of accounts with the period's movement, in code order. */
  accounts(): Promise<readonly ReturnAccountRecord[]>;
  /** The period's posted entries with their lines, in date and number order. */
  journals(): Promise<readonly ReturnJournalRecord[]>;
  /**
   * The payslips of the period's approved payroll runs: what was actually paid, which is the only
   * thing a social-security filing may declare. Empty when nothing of the period was approved.
   */
  payslips(): Promise<readonly ReturnPayslipRecord[]>;
  /** Hires, terminations and salary changes of the period, in date order. */
  employeeEvents(): Promise<readonly ReturnEmployeeEventRecord[]>;
  /** What customers withheld from the company on receipts dated in the period, in date order. */
  withholdingsSuffered(): Promise<readonly ReturnWithholdingSuffered[]>;
}

/** Something an authority asks for beyond the period. */
export interface MarketReturnOption {
  /** The authority's own name for it: `tipoEnvio`, `numOrden`. */
  name: string;
  labelKey: string;
  /**
   * `CHOICE` is checked against `values`; `DATE` must be `YYYY-MM-DD`; `AMOUNT` is a non-negative
   * amount in the books' currency, a dot before at most two decimals and no thousands separator —
   * a figure only the taxpayer holds, such as the balance in its favour on the last return.
   * `PERCENT` is a percentage from 0 to 100 with up to four decimals, as the authority publishes it
   * (`6.19`, not `0.0619`).
   */
  kind: 'TEXT' | 'DATE' | 'CHOICE' | 'AMOUNT' | 'PERCENT';
  values?: readonly string[];
  /** Required for every filing of this kind. A rule that depends on another option is the generator's. */
  required?: boolean;
  /** Whether the option is this company's: one form of several asks for it. Absent, it is everyone's. */
  concerns?(filer: ReturnFiler): boolean;
}

/**
 * Why a return cannot be filed, in this market's own words.
 *
 * Returned rather than thrown: a market package does not depend on the product's i18n or HTTP
 * layers, so it names the message and the engine raises it. Refusing is the point — a Dominican 606
 * filed with a purchase nobody classified, or a supplier without a tax id, is rejected whole by the
 * DGII, and discovering that at the upload on the deadline is worse than being told here.
 */
export interface ReturnRefusal {
  /** Catalogue key of the message. */
  messageKey: string;
  /**
   * The values the message names. What the screen already has a name for — an option of the filing —
   * is cited by its key and worded in the reader's language, never by the parameter's own name.
   */
  params?: Readonly<Record<string, string | number | { readonly messageKey: string }>>;
}

/**
 * Why the authority does not ask this company for a filing this period, in the market's words and
 * with the rule it rests on.
 *
 * Not a refusal: the file can still be produced — to check it, or because the authority asks for it
 * anyway — but the calendar does not show the month as owed, and whoever files is told why.
 */
export interface ReturnDispensation {
  /** Catalogue key of the explanation. */
  messageKey: string;
  params?: Readonly<Record<string, string | number>>;
  /** The rule, by its official name: what a person would cite if the authority asked. */
  basis: string;
}

/**
 * What a market decides a dispensation from. `sales` is present when a period was built; without
 * it the answer is about the company as it is set up (the calendar's view of a month not yet built).
 */
export interface ReturnDispensationFacts {
  /** Which comprobantes the company issues, where its market has two kinds; null if not set. */
  emissionMode: 'BOTH' | 'ELECTRONIC' | 'TRADITIONAL' | null;
  /** Who files, with what it declared to its authority: a tax regime of its own files other returns. */
  filer: ReturnFiler;
  sales?: readonly ReturnSalesRecord[];
}

/** What a generator produces: the file and how many records it declares, or why it cannot. */
export type MarketReturnResult =
  | { readonly file: string; readonly records: number; readonly refusal?: undefined }
  | { readonly refusal: ReturnRefusal; readonly file?: undefined };

/** One filing a market's authority receives, and how the product produces it. */
export interface MarketReturnFiling {
  /** The authority's own name for it: `606`, `balanza`. Unique within the market. */
  code: string;
  labelKey: string;
  /**
   * `MONTHLY` for a filing with a deadline every month; `ON_REQUEST` for one the authority asks
   * for when it audits, refunds or offsets — tracking that as monthly would show eleven months
   * «not filed» that were never due; `ANNUAL` for one that covers a fiscal year.
   */
  periodicity: 'MONTHLY' | 'ANNUAL' | 'ON_REQUEST';
  /**
   * `ANNUAL` only: the months a fiscal year may close in, as the authority lets a company choose
   * (the DGII: March, June, September or December). The filing is asked for by its closing month,
   * and covers the twelve months that end there.
   */
  closingMonths?: readonly number[];
  /** What the file is, for the download: `text/plain`, `application/xml`. */
  mediaType: string;
  /** Its extension, without the dot. */
  extension: string;
  /** Whether the filing calendar tracks it month by month. */
  tracked: boolean;
  /** What the authority asks for beyond the period, checked by the engine before the build. */
  options?: readonly MarketReturnOption[];
  /**
   * A permission this filing needs beyond the right to read the returns, where what it carries is
   * not what everyone who reads returns may see.
   *
   * The Dominican social-security files name every employee, their social-security number and their
   * salary: a sales return does not, and whoever may read one should not thereby read the other.
   * Named by the product's own permission key, as `prepareWith` names its routes.
   */
  permission?: string;
  /**
   * Whether the filing is this company's at all: a form that exists only for the taxpayers of a
   * special regime is not offered to the others. Absent, it is every company's of the market.
   * Asked for directly by one it is not for, its generator refuses it and says why.
   */
  concerns?(filer: ReturnFiler): boolean;
  /** When the authority does not ask for this filing; absent for a filing that is always owed. */
  dispensation?(facts: ReturnDispensationFacts): ReturnDispensation | null;
  /**
   * The dispensation turns on what the company issued in the period, so a built period hands it its
   * sales. Without it they are not read: an annual return would load a year of them for nothing.
   */
  dispensationReadsSales?: true;
  /** The file itself, from the period's facts. */
  build(
    dataset: ReturnDataset,
    options: Readonly<Record<string, string>>,
  ): Promise<MarketReturnResult> | MarketReturnResult;
  /**
   * What the file is called when it is downloaded. Some authorities name the file after the filer
   * and an option (the TSS: `AM_<RNC>_<MMAAAA>.txt`), so both are given; most need the period only.
   */
  fileName(period: ReturnPeriod, context?: ReturnFileNameContext): string;
}

/** What a file's name may depend on beyond the period. */
export interface ReturnFileNameContext {
  readonly filer: ReturnFiler;
  readonly options: Readonly<Record<string, string>>;
}

export interface MarketReturns {
  /**
   * The return generator the product has for the market, by the name the client knows it under,
   * or null where it produces no return files there.
   */
  generator: string | null;
  /** Day of the following month a monthly return falls due, where the product knows it. */
  dueDay: number | null;
  /** The reports to prepare the returns with where there is no generator. */
  prepareWith: readonly ReturnPreparationReport[];
  /**
   * The periodic filings the authority requires, by their official name. Only populated where the
   * obligation is named and specific; an empty list means "not modelled", never "none".
   */
  obligations: readonly string[];
  /** The files the product generates for this market, each from the period's own facts. */
  filings: readonly MarketReturnFiling[];
  /** What the product generates and what it does not, as coverage lines. */
  coverage: readonly CapabilityCoverage[];
}
