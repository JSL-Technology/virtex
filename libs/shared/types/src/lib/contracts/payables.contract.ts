/** What a supplier's bill, and what is paid of it, can be. */

/** Where a supplier's bill stands between its draft and its last payment. */
export enum VendorBillStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  /**
   * Held by the three-way match (audit 2026-11-07, CMP-01): it bills more than was received, or a
   * price outside the tolerance of the order. Not posted and not payable until someone other than
   * the submitter releases it with a reason.
   */
  ON_HOLD = 'ON_HOLD',
  OPEN = 'OPEN',
  PARTIALLY_PAID = 'PARTIALLY_PAID',
  PAID = 'PAID',
  VOID = 'VOID',
  REJECTED = 'REJECTED',
}
export type VendorBillStatusValue = `${VendorBillStatus}`;

/** Where a batch of payments to suppliers stands. */
export enum PaymentBatchStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  PAID = 'PAID',
  VOID = 'VOID',
}
export type PaymentBatchStatusValue = `${PaymentBatchStatus}`;

/**
 * Whether a bill line buys goods or services. The 606 reports the two bases separately and every
 * withholding regime that tells them apart levies on services only, so the split is a fact about
 * each line, not a figure typed for the whole document (audit 2026-10-31, AP-02).
 */
export enum VendorBillLineNature {
  GOODS = 'GOODS',
  SERVICES = 'SERVICES',
}
export type VendorBillLineNatureValue = `${VendorBillLineNature}`;

/**
 * A debit note is a posted document: it reduced what the supplier is owed and booked an entry when
 * it was issued. From then on it is corrected the way every posted document is — voided, with a
 * reversing entry, a reason, a date and an author — never edited or deleted. Editing its amount
 * used to leave the entry and the bill's balance saying something else; deleting it left the entry
 * in the ledger for a document that no longer existed.
 */
export enum VendorDebitNoteStatus {
  POSTED = 'POSTED',
  VOIDED = 'VOIDED',
}
export type VendorDebitNoteStatusValue = `${VendorDebitNoteStatus}`;

/** What a document somebody handed in as a bill turned out to be when it was read. */
export const BILL_DOCUMENT_KINDS = ['invoice', 'credit_note', 'debit_note', 'receipt', 'not_a_bill'] as const;
export type BillDocumentKind = (typeof BILL_DOCUMENT_KINDS)[number];

/** How the product or the account of a line that was read was chosen. */
export const BILL_LINE_MATCHES = ['history', 'code', 'name'] as const;
export type BillLineMatch = (typeof BILL_LINE_MATCHES)[number];

/**
 * How the document was read: by a model, which may misread and says how sure it is, or field by
 * field from the supplier's electronic document, which states its own figures. The person is told
 * which: «AI · 100 %» on what nobody inferred was not true (QA-17).
 */
export const BILL_READING_SOURCES = ['AI_READING', 'ELECTRONIC_DOCUMENT'] as const;
export type BillReadingSource = (typeof BILL_READING_SOURCES)[number];

/** A figure of the bill the server may refuse as stated. */
export const BILL_FIGURE_FIELDS = ['taxRate', 'taxAmount', 'taxToCost', 'withholding', 'baseSplit'] as const;
export type BillFigureField = (typeof BILL_FIGURE_FIELDS)[number];

/** What the law asks to know about the purchase before its withholding can be resolved. */
export const OPEN_WITHHOLDING_QUESTIONS = ['SUPPLIER_NOT_CLASSIFIED', 'FOREIGN_CONCEPT_NOT_STATED'] as const;
export type OpenWithholdingQuestion = (typeof OPEN_WITHHOLDING_QUESTIONS)[number];

/** What the bill does not agree with its order about. */
export const BILL_MATCH_EXCEPTION_KINDS = ['QUANTITY', 'PRICE'] as const;
export type BillMatchExceptionKind = (typeof BILL_MATCH_EXCEPTION_KINDS)[number];

/**
 * Why a supplier's number was refused. Each has its sentence in the catalogue
 * (`accounts_payable.supplier_document_reason.*`), because the message used to end in the bare
 * word: «… (format)» (QA-23).
 */
export const RECEIVED_DOCUMENT_ERRORS = ['format', 'unknown_type', 'check_digit'] as const;
export type ReceivedDocumentError = (typeof RECEIVED_DOCUMENT_ERRORS)[number];

/**
 * What came of checking the number on a supplier's document. `unverified` is an answer, not a failure:
 * the market's number has no published shape to check.
 */
export const RECEIVED_DOCUMENT_STANDINGS = ['ok', 'missing', 'invalid', 'unverified'] as const;
export type ReceivedDocumentStanding = (typeof RECEIVED_DOCUMENT_STANDINGS)[number];

/**
 * What whoever records a supplier's document should know about its number, although nothing forbids
 * it.
 */
export const RECEIVED_DOCUMENT_WARNINGS = ['no_tax_credit', 'credit_note_on_bill', 'sales_only_type'] as const;
export type ReceivedDocumentWarning = (typeof RECEIVED_DOCUMENT_WARNINGS)[number];

/** What the company answers its supplier about an electronic document it received. */
export const RECEIVED_ANSWER_VERDICTS = ['ACCEPTED', 'REJECTED'] as const;
export type ReceivedAnswerVerdict = (typeof RECEIVED_ANSWER_VERDICTS)[number];

/** Whether anything more may be ordered from, billed by or paid to a supplier. */
export enum SupplierStatus {
  ACTIVE = 'ACTIVE',
  BLOCKED = 'BLOCKED',
}
export type SupplierStatusValue = `${SupplierStatus}`;

/** The kind of account a supplier is paid into. */
export enum SupplierBankAccountType {
  CHECKING = 'CHECKING',
  SAVINGS = 'SAVINGS',
}
export type SupplierBankAccountTypeValue = `${SupplierBankAccountType}`;

/**
 * What the number on a supplier's document is, in the market it was issued in. Nothing in the product
 * decides by it: it is recorded, and it names the field.
 */
export const RECEIVED_DOCUMENT_KINDS = ['NCF', 'CFDI_UUID', 'NFE_KEY', 'CUFE', 'FISCAL_NUMBER', 'INVOICE_NUMBER'] as const;
export type ReceivedDocumentKind = (typeof RECEIVED_DOCUMENT_KINDS)[number];

/**
 * Who sells, on a document the buyer issues: somebody the authority does not know as a taxpayer, nobody
 * named (a toll, a parking meter), or a supplier established abroad.
 */
export const SELF_ISSUED_COUNTERPARTIES = ['UNREGISTERED', 'NONE', 'FOREIGN'] as const;
export type SelfIssuedCounterparty = (typeof SELF_ISSUED_COUNTERPARTIES)[number];
