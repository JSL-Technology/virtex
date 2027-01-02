/**
 * The purchases a tax return declares, asked for without knowing who keeps them.
 *
 * The DGII returns live in Sales' compliance module, and the 606 and 609 are about purchases:
 * Compliance read `VendorBill` — and then `VendorDebitNote` — straight out of Purchasing, an edge
 * the module map forbids (`ventas` may not depend on `compras`). The question travels through this
 * contract now and is answered by the owner of the documents, who knows which states count as
 * issued and how a credit note splits between goods and services.
 *
 * Plain data only: dates as `YYYY-MM-DD`, amounts as numbers in the document's currency.
 */
export interface PurchaseFiscalQuery {
  readonly organizationId: string;
  /** First day of the period, inclusive. */
  readonly from: string;
  /** Last day of the period, inclusive. */
  readonly to: string;
}

export type PurchaseFiscalDocumentKind = 'bill' | 'credit_note';

/** One supplier comprobante, with every figure a purchases return reports. */
export interface PurchaseFiscalDocument {
  readonly kind: PurchaseFiscalDocumentKind;
  /** The product's own number for it, to name it in an error a person must act on. */
  readonly reference: string;
  readonly supplierName: string | null;
  readonly supplierTaxId: string | null;
  /**
   * Which document `supplierTaxId` is, by its catalogue code (`RNC`, `CEDULA`), and the state that
   * issued it: present exactly when the number is, as the bill froze them (L-8c). A return reads
   * the kind of identifier here, never from the number's shape.
   */
  readonly supplierTaxIdType: string | null;
  readonly supplierTaxIdCountry: string | null;
  /** ISO 3166-1 alpha-2 country where the supplier is established; null when not recorded. */
  readonly supplierCountry: string | null;
  readonly fiscalNumber: string | null;
  /**
   * The document is one the company issued itself and its authority rejected or never took: the
   * purchase happened and its withholdings are owed, but nothing valid backs it (QA-01). A return
   * that lists comprobantes cannot list it, and no tax is deducted with it.
   */
  readonly withoutValidDocument: boolean;
  /**
   * The supplier's own number for the document that supports the purchase — its invoice, contract,
   * promissory note or receipt — as the bill records it. Not the comprobante (`fiscalNumber`): a
   * supplier abroad issues no NCF, and the DGII's 609 asks for this document (QA-22).
   */
  readonly supplierDocumentNumber: string | null;
  /** The comprobante this one modifies: a credit note's bill, a bill's corrected original. */
  readonly modifiedFiscalNumber: string | null;
  readonly date: string;
  readonly paidOn: string | null;
  /**
   * What the market's authority asked about the purchase, by the keys that market declares
   * (`MarketPurchases.fiscalAttributes`) — the Dominican 606's kind of goods or services and kind
   * of income-tax withholding among them. Three fields of this contract were those DGII codes.
   */
  readonly fiscalAttributes: Readonly<Record<string, string>>;
  /** The withholding regimes the bill followed, by the market's codes; none for an exception or a note. */
  readonly withholdingRegimeCodes: readonly string[];
  /**
   * The authority's own code for how the purchase was paid, from the payment method that settled it
   * (`payment_methods.fiscal_code`); null where the market publishes no such catalogue, or where
   * nothing records how it was paid.
   */
  readonly paymentFiscalCode: string | null;
  readonly servicesAmount: number;
  readonly goodsAmount: number;
  readonly taxAmount: number;
  readonly taxWithheld: number;
  readonly taxProportional: number;
  readonly taxToCost: number;
  readonly incomeTaxWithheld: number;
  readonly exciseAmount: number;
  readonly otherTaxes: number;
  readonly serviceCharge: number;
  readonly total: number;
  /**
   * The currency every figure above is in: the document's own, as the supplier billed it. A return
   * reports in the books' currency, so the dataset converts them (QA-02).
   */
  readonly currencyCode: string;
  /** Units of the books' currency per unit of `currencyCode`, as the bill was booked. 1 in the books' own. */
  readonly exchangeRate: number;
}

export interface PurchaseFiscalRecordsSource {
  /** Stable identifier of the answering module. Never shown. */
  readonly sourceName: string;

  /**
   * Every comprobante with a fiscal number received in the period — bills and the credit notes
   * issued against them — excluding drafts, rejected bills and anything voided, in date order.
   */
  fiscalDocuments(query: PurchaseFiscalQuery): Promise<PurchaseFiscalDocument[]>;

  /**
   * Bills from suppliers established outside `homeCountry`, fiscal number or not, excluding
   * drafts, rejected and voided ones, in date order. A supplier with no country recorded counts as
   * domestic.
   */
  foreignPurchases(query: PurchaseFiscalQuery, homeCountry: string): Promise<PurchaseFiscalDocument[]>;
}
