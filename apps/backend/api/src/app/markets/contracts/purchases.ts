import type { FiscalFieldSpec, StatedDocument } from './identity';

/**
 * What a supplier's document is in a market, and how a purchase is recorded for its authority.
 */

/** The outcome of checking the number on a supplier's document. */
/**
 * Why a supplier's number was refused. Each has its sentence in the catalogue
 * (`accounts_payable.supplier_document_reason.*`), because the message used to end in the bare
 * word: «… (format)» (QA-23).
 */
export type ReceivedDocumentError = 'format' | 'unknown_type' | 'check_digit';

export interface ReceivedDocumentCheck {
  /**
   * `unverified` is an honest answer, not a failure: the market's number has no published shape the
   * product checks, so it is kept as written and the person is told it was not verified.
   */
  status: 'ok' | 'missing' | 'invalid' | 'unverified';
  /** Which number the market's documents carry (see {@link MarketReceivedDocument.kind}). */
  kind: string;
  normalized: string | null;
  /** The authority's document type, where the number encodes one. */
  type: string | null;
  /** Why the number was refused: `format`, `check_digit`, or a reason the market's rule names. */
  error: ReceivedDocumentError | null;
  /** What is unusual but can be right, in the market rule's own terms. */
  warnings: string[];
  /**
   * The authority needs the supplier's own identifier on a document of this kind, so a purchase
   * backed by it cannot be filed for a supplier the company has not identified.
   *
   * False where the document is self-issued (a Dominican B13 for a minor expense, a B17 for a
   * payment abroad: the counterparty has no local identifier by definition), and in a market whose
   * number no authority publishes.
   */
  requiresSupplierTaxId: boolean;
  /**
   * The number is an electronic fiscal document's (a Dominican e-NCF), which only an issuer the
   * authority authorised can issue. Some withholdings are lifted for those (NG 02-2026).
   */
  electronic: boolean;
}

/**
 * The number on a supplier's document. A Dominican bill carries an NCF the DGII assigned, a
 * Mexican one the CFDI folio fiscal, a Brazilian one the 44-digit NF-e access key; a US bill only
 * the supplier's own invoice number, which no authority checks.
 */
export interface MarketReceivedDocument {
  /**
   * A stable name for what the number is: `NCF`, `CFDI_UUID`, `NFE_KEY`, `CUFE`, `FISCAL_NUMBER`,
   * `INVOICE_NUMBER`. Opaque to the core: it is recorded and shown, never branched on.
   */
  kind: string;
  /** Catalogue key of the number's label on purchase forms. */
  labelKey: string;
  /** What the number is, in English, for a reader of the document (a person, or a model). */
  description: string;
  /**
   * A number of this shape, to show as the sample of an import template or a form's placeholder.
   * It must pass {@link check} — `market-catalogue.spec.ts` holds every market to that. Absent
   * where the market publishes no shape the product checks: there is nothing to show, and another
   * market's number is not a sample of this one.
   */
  example?: string;
  /** The market's own rule. Total: any input, including nonsense, gets an answer. */
  check(raw: string): ReceivedDocumentCheck;
  /**
   * The market's electronic document, as the company's electronic receptor received it, read field
   * by field — no model, no guess: what the signed document states, or null where it is not one
   * this market reads (malformed, or of a kind that is not a supplier's sale to the company).
   * Absent where the product receives no electronic documents in the market.
   */
  read?(payload: string): ReceivedDocumentReading | null;
}

/** A received electronic document, read: the figures a purchase is entered from. */
export interface ReceivedDocumentLine {
  description: string;
  code: string | null;
  quantity: number | null;
  /** As billed, before the line's own discount: `amount` is what the line costs. */
  unitPrice: number | null;
  /** The line's part of the subtotal, after its discounts and its share of the document's. */
  amount: number | null;
  /** Null where the document does not say it. */
  nature: 'GOODS' | 'SERVICES' | null;
  /** The principal tax's rate on the line, as a fraction; zero when exempt, null where not said. */
  taxRate: number | null;
}

export interface ReceivedDocumentReading {
  documentKind: 'invoice' | 'credit_note' | 'debit_note';
  supplierName: string | null;
  supplierTaxId: string | null;
  /** How to reach the supplier, as they state it: what their record starts from when the company has none. */
  supplierContact: { address: string | null; email: string | null; phone: string | null };
  /** Whom the document names as its buyer; null where it names nobody, as a sale to a final consumer. */
  buyerTaxId: string | null;
  supplierFiscalNumber: string | null;
  modifiedSupplierFiscalNumber: string | null;
  issueDate: string | null;
  dueDate: string | null;
  /** The currency the figures below are in. */
  currencyCode: string | null;
  /** The authority's payment-form code, from the market's own list; null where the document does not settle it. */
  paymentMethodCode: string | null;
  lines: ReceivedDocumentLine[];
  /**
   * What the document's own discounts and surcharges over the whole added to its lines (negative: a
   * discount), already spread over them; null where it has none.
   */
  documentAdjustment: number | null;
  /** Before the principal tax, the service charge and any other tax. */
  subtotal: number | null;
  taxAmount: number | null;
  serviceCharge: number | null;
  /** Excise borne on the purchase. */
  exciseAmount: number | null;
  /** Taxes other than the principal one, the excise and the service charge. */
  otherTaxes: number | null;
  total: number | null;
}

/**
 * A document the BUYER issues to back a purchase, where its authority has one: the Dominican E41
 * (purchase from someone who issues none), E43 (minor expenses) and E47 (payments abroad).
 *
 * Without it a company that buys from an informal supplier, records a toll or pays a foreign
 * provider has nothing valid to back the expense with: it is the document that makes the purchase
 * deductible and reportable (Ley 32-23, art. 37). The product issues it like any document of its
 * own — numbered from the company's range, signed, sent and followed up (QA-01, R-02).
 */
export interface MarketSelfIssuedPurchaseDocument {
  /** The authority's type code, as ranges and the document catalogue name it: `E41`. */
  code: string;
  /** Catalogue key of the document's name. */
  labelKey: string;
  /**
   * Who sells, as the document requires them:
   *
   * - `UNREGISTERED`: a person at home the authority does not know as a taxpayer, so who issues no
   *   document of their own, named on it by their personal identifier (the 41's informal supplier:
   *   NG 01-2020, art. 3.t, and what the 606's own tool checks of that supplier);
   * - `NONE`: nobody is named (the 43's minor expenses: a toll, a parking meter);
   * - `FOREIGN`: a supplier established abroad (the 47), named by its own identifier.
   */
  counterparty: 'UNREGISTERED' | 'NONE' | 'FOREIGN';
  /**
   * The documents an `UNREGISTERED` supplier may be named by, as their record states the document
   * (L-8c); where absent, any document the market issues to register a person.
   */
  acceptsCounterpartyDocument?: (document: StatedDocument) => boolean;
  /**
   * Whether the document may declare consumption tax. The 43 and the 47 are exempt by definition:
   * their schema forces every line exempt, so a purchase taxed otherwise cannot be backed by them.
   */
  carriesConsumptionTax: boolean;
}

export interface MarketPurchases {
  /**
   * A purchase must record the supplier's authority-issued document number, in the authority's
   * shape. False: the supplier's own invoice number is enough.
   */
  supplierFiscalNumber: boolean;
  /** Purchases are classified for an authority report. */
  purchaseClassification: boolean;
  receivedDocument: MarketReceivedDocument;
  /**
   * What the market's authority asks a purchase to state beyond its figures and its document: the
   * Dominican 606's kind of goods or services and kind of income-tax withholding, the Mexican
   * DIOT's kind of third party and operation. Stored in `vendor_bills.fiscal_attributes`, validated
   * against this schema, and the form is drawn from it — the same mechanism as the registration data
   * an authority requires (`MarketIdentity.fiscalFields`), so a market adds one by declaring it.
   *
   * Empty where the authority asks for nothing beyond the document and the amounts. These used to
   * be columns of `vendor_bills` holding DGII codes, on every purchase of every market.
   */
  fiscalAttributes: readonly FiscalFieldSpec[];
  /**
   * The documents the company issues ITSELF for a purchase (see {@link MarketSelfIssuedPurchaseDocument}).
   * Absent or empty where its authority has none: the supplier's own document is all there is.
   */
  selfIssuedDocuments?: readonly MarketSelfIssuedPurchaseDocument[];
  /**
   * The document types that back a purchase from a person the authority does not know as a taxpayer,
   * electronic or on paper, by its codes: the document itself says who the supplier is, whatever the
   * supplier's record does. Its withholdings are the ones for an unregistered person.
   */
  unregisteredSupplierDocuments?: readonly string[];
  /**
   * What the withholding regimes applied already say of the purchase, by the keys of
   * {@link fiscalAttributes}: the authority asks for the KIND of income withheld from, and the rule
   * that withheld it is about one kind. It fills what nobody answered, never what somebody did; a
   * regime that does not settle the answer leaves it to be asked.
   */
  answersFromWithholding?: (regimeCodes: readonly string[], answers: Readonly<Record<string, string>>) => Record<string, string>;
  /**
   * The kind of service a purchase is for its withholding (`MarketWithholding.serviceCategories`),
   * from what it states for its authority: the one stated as such, or the one its classification
   * already says — a purchase classified as rent is rent. Null when neither does.
   */
  withholdingServiceCategoryOf?: (answers: Readonly<Record<string, string>>) => string | null;
}
