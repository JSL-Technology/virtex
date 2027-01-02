/**
 * What a market declares about itself, as both halves of the product read it.
 *
 * ## Why this exists
 *
 * A United States company used to receive a Dominican product (QA C-06): the payment methods screen
 * said the DGII fixed them, the invoice offered «Withholding at source» and a «Designated withholding
 * agent», the fiscal returns page described the DGII formats, and the default customer was
 * «Consumidor final». None of it was a decision anybody made for the United States — each screen had
 * been written for the first market and nothing told it otherwise.
 *
 * The answer is not an `if (country === 'DO')` in each screen; it is one declaration per market of
 * what that market has, read by every screen that needs to know. The server builds it (see
 * `apps/backend/api/src/app/contracts/country-pack`) and serves the public half at
 * `GET /localization/country-pack`; this file is the shape both sides compile against, so a field the
 * server stops sending is a compile error in the client rather than a screen that quietly falls back
 * to the Dominican behaviour.
 *
 * Only capabilities and presentation travel here. The seeds a market provisions with — its payment
 * methods, payroll parameters and concepts — stay on the server.
 */

/** How a market's consumption tax is expressed. */
export type CountryTaxModel =
  /** A national rate table (ITBIS, IVA, IGV): the tenant's tax catalogue holds the rates. */
  | 'NATIONAL_RATES'
  /**
   * No national rate: the rate is the sum of the jurisdictions the sale is sourced to (US sales tax,
   * Brazil's ICMS/ISS). The tenant registers the jurisdictions where it collects.
   */
  | 'BY_JURISDICTION';

/** Whether the tenant may shape its payment-method catalogue. */
export type PaymentMethodCatalogue =
  /** The tax authority fixes the list and its codes (DGII's 606 «Forma de pago»). Read-only. */
  | 'AUTHORITY_FIXED'
  /** The tenant adds, renames and retires methods; the seeded ones are only a starting point. */
  | 'EDITABLE';

/** Which periodic-return generator the product has for a market, if any. */
export type FiscalReturnGenerator = 'DGII' | 'SAT';

/** A report a tenant can prepare its returns with, where the product generates no file for them. */
export interface CountryPackReportLink {
  /** Catalogue key of the report's name. */
  labelKey: string;
  /** Absolute application route (pages mount in tabs, so links must be absolute). */
  route: string;
}

/** Examples a form shows as placeholders: the market's own shapes, never another country's. */
export interface CountryPackExamples {
  /** A city of the market, as written there. */
  city: string;
  /** A postal code in the market's format, or null where the market has none. */
  postalCode: string | null;
  /** A phone number in national notation. */
  phone: string;
}

/**
 * One coded answer an authority admits for a field it asks about.
 *
 * The code is the authority's own and is what gets filed. `labelKey` is a catalogue key where the
 * label is an ordinary category the reader needs in their language; where it is absent the
 * authority's own wording (`label`) is shown as it is, because that exact wording is what the
 * filing is validated against.
 */
export interface CountryPackFiscalOption {
  code: string;
  label: string;
  labelKey: string | null;
  /** Offered only to these kinds of person, where the authority's catalogue says so; null: to every kind. */
  appliesTo: Array<'company' | 'individual'> | null;
  /** In a multi-valued field: an answer that stands alone, never chosen beside another. */
  exclusive: boolean;
  /** Offered only beside these answers of another field (`key`); null: beside any. */
  onlyWith: { key: string; codes: string[] } | null;
}

/**
 * A field an authority asks about, for a form to draw itself from.
 *
 * These used to be columns of `vendor_bills` holding one authority's codes, and the screens that
 * captured them held that authority's code tables in the client's own source. A market declares
 * them (`MarketPurchases.fiscalAttributes`); the server validates the answers against the same
 * declaration, so a market is added by declaring it and no screen is touched.
 */
export interface CountryPackFiscalField {
  /** The key the answer is stored under. */
  key: string;
  label: string;
  labelKey: string | null;
  help: string | null;
  helpKey: string | null;
  required: boolean;
  type: 'select' | 'text';
  /** The authority admits several answers at once. */
  multiple: boolean;
  /** For `select`: the authority's own catalogue. Empty for `text`. */
  options: CountryPackFiscalOption[];
  /** The codes mean nothing to whoever answers: only the labels are shown. */
  hideCodes: boolean;
  /** For `text`: the shape the server accepts, anchored at both ends. */
  pattern: string | null;
  /** Placeholder, in the market's own shape. */
  example: string | null;
  /** Asked only of these kinds of person; null: of every kind. */
  appliesTo: Array<'company' | 'individual'> | null;
  /**
   * A buyer field's `required` binds only a buyer that states a tax ID (`identified`), the field
   * being optional to one that states none; null: `required` binds every buyer it is asked of.
   */
  requiredOf: 'identified' | null;
  /**
   * Whether the field is answered follows another answer of the same profile: required when `key`
   * holds one of `requiredFor`, to be left empty when it holds one of `refusedFor`, optional
   * otherwise; `required` then says nothing. Null: the field stands on its own.
   */
  dependsOn: { key: string; requiredFor: string[]; refusedFor: string[] } | null;
}

export interface PublicCountryPack {
  /** ISO 3166-1 alpha-2, upper case. */
  countryCode: string;

  /** The tax authority as it names itself (`DGII`, `SAT`, `IRS`), or null. */
  fiscalAuthority: string | null;

  documents: {
    /**
     * The authority numbers sales documents (NCF/e-NCF, CFDI folio, CAE…), so the invoice shows the
     * fiscal-document section. False where invoices are numbered internally and nothing else.
     */
    fiscalNumbering: boolean;
    /**
     * A purchase must record the supplier's authority-issued document number, in the authority's
     * shape (the NCF a 606 line is reported under). False: the supplier's own invoice number.
     */
    supplierFiscalNumber: boolean;
    /** Catalogue key for the supplier document number's label on purchases. */
    supplierDocumentNumberKey: string;
    /** A number of that shape, as the field's placeholder; null where the market publishes none. */
    supplierDocumentExample: string | null;
    /** The product reads a supplier's electronic document in this market: attaching its XML fills in the bill. */
    supplierElectronicDocument: boolean;
    /** Purchases are classified for an authority report (DGII 606 «Tipo de bienes y servicios»). */
    purchaseClassification: boolean;
  };

  purchases: {
    /**
     * What the authority asks about a purchase beyond its figures and its document. Empty where it
     * asks for nothing: the form then shows no such section at all.
     */
    fiscalAttributes: CountryPackFiscalField[];
    /**
     * The documents the company issues ITSELF to back a purchase whose supplier issues none (the
     * Dominican E41, E43 and E47). Empty where the authority has none: the form then only asks for
     * the supplier's own document.
     */
    selfIssuedDocuments: CountryPackSelfIssuedDocument[];
  };

  customers: {
    /**
     * What the company's authority has it state about a buyer on every document, beyond the buyer's
     * name, document and address: AFIP's receiver VAT condition. Answered once on the customer and
     * frozen on each document. Empty where the authority asks nothing more of a buyer: the customer
     * form then shows no such section.
     */
    fiscalAttributes: CountryPackFiscalField[];
  };

  products: {
    /**
     * What a product states about its excises in this market (the Dominican ISC of Table I: code,
     * degrees of alcohol, reference quantities, retail price), stored in its `fiscalCodes`. Empty
     * where the market computes no excise by code: the product form then shows no such section.
     */
    fiscalAttributes: CountryPackFiscalField[];
  };

  /**
   * Withholding at source exists in this market: the buyer may withhold part of the tax or of the
   * price and remit it on the seller's behalf. Drives the withholding fields of invoices and bills
   * and the taxpayer classification of customers and suppliers.
   */
  withholding: {
    applies: boolean;
    /**
     * Tax regimes of their own a customer or a supplier may be under, apart from the ordinary one
     * and from what kind of taxpayer they are: each changes what is withheld between the parties.
     * Empty where the market has none, and then nothing asks about it.
     */
    partyTaxRegimes: ReadonlyArray<{ code: string; label: string; labelKey: string }>;
  };

  taxes: {
    model: CountryTaxModel;
    /** Catalogue key of the tax's generic name in this market («Sales tax», «IVA»…). */
    nameKey: string;
    /**
     * What the market CALLS its principal consumption tax, as it prints on a document: `ITBIS`,
     * `IGV`, `ISV`, `ITBMS`, `IVA`, `Sales Tax`. Verbatim and untranslated — it is the authority's
     * word, not a label — and declared once, by the market (`markets/<cc>/taxes.ts`).
     *
     * The invoice's tax column took it from a regional wording patch, which meant a market without
     * a patch read «Impuesto» and the two sources could disagree: Honduras levies the ISV and
     * Panama the ITBMS, and neither had a patch, so both printed the neutral word.
     */
    principalName: string;
  };

  paymentMethods: {
    catalogue: PaymentMethodCatalogue;
    /** Whose catalogue it is when fixed («DGII»), for the screen to say so. */
    authority: string | null;
  };

  payroll: {
    /**
     * Who keeps the statutory rates: the platform, for a market whose rules the payroll engine
     * computes, or the company itself, for one whose rates it records as editable defaults.
     */
    statutoryParameters: 'PLATFORM' | 'COMPANY';
  };

  einvoicing: {
    /** The regime's own name, as the authority calls it, or null where the market has none. */
    regime: string | null;
    /** The market's law mandates electronic invoicing. A fact about the country, not the product. */
    required: boolean;
    /**
     * How the taxpayer authenticates: `CERTIFICATE` where the authority publishes its endpoints and
     * authenticates with the signing certificate (nothing to configure), `ENDPOINT` where the
     * company contracts one and configures it.
     */
    channel: 'CERTIFICATE' | 'ENDPOINT' | null;
    /** What the regime asks of the company beyond the environment, by field name. */
    settingsFields: string[];
    /** What the authority issues with an authorised range, where it issues anything. */
    rangeSecret: 'AUTHORISED_FOLIOS' | 'TECHNICAL_KEY' | null;
  };

  fiscalReturns: {
    /** The generator the product has, or null where it produces no return files for the market. */
    generator: FiscalReturnGenerator | null;
    /** Day of the following month a monthly return falls due, where the product knows it. */
    dueDay: number | null;
    /** The reports to prepare the returns with where there is no generator. */
    prepareWith: CountryPackReportLink[];
  };

  examples: CountryPackExamples;
}

/** A document the company issues itself to back a purchase, as the bill form offers it. */
export interface CountryPackSelfIssuedDocument {
  /** The authority's type code: `E41`. */
  code: string;
  /** Catalogue key of the document's name. */
  labelKey: string;
  /** Who may be the supplier: someone the authority does not register, nobody named, or one abroad. */
  counterparty: 'UNREGISTERED' | 'NONE' | 'FOREIGN';
  /** Whether it may declare consumption tax; false where the authority makes it exempt by definition. */
  carriesConsumptionTax: boolean;
}

/** First-level division of a market, as the country pack endpoint lists it. */
export interface CountryPackDivision {
  code: string;
  name: string;
}

/** The answer of `GET /localization/country-pack`: the tenant's pack and its address divisions. */
export interface TenantCountryPackResponse extends PublicCountryPack {
  /** What the first-level division is called there (State, Provincia…), verbatim. */
  divisionLabel: string | null;
  divisions: CountryPackDivision[];
  /**
   * What the locality line of an address is there, where it is not the city: Chile's comuna, which
   * its documents read as one. The market's word and its catalogue key; null where it is the city.
   */
  locality: { label: string; labelKey: string } | null;
}
