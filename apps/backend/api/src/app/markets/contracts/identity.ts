/**
 * How a market identifies people and taxpayers: the documents it issues, the arithmetic that
 * checks them, and the registration data its authority requires beyond name, identifier and
 * address.
 */

/**
 * Whether the taxpayer is a legal entity or a natural person.
 *
 * Several markets issue a different identifier to each — an EIN versus an SSN/ITIN, a CNPJ versus a
 * CPF, an RNC versus a cédula — and several more encode the distinction inside one identifier (an
 * RFC's length, a CUIT's prefix, a RIF's type letter). Without it a validator has to accept the
 * union of both schemes, which is materially weaker.
 */
export enum TaxpayerKind {
  COMPANY = 'company',
  INDIVIDUAL = 'individual',
}

/** {@link TaxpayerKind} as its string values, for data that travels through JSON. */
export type TaxpayerKindValue = `${TaxpayerKind}`;

/**
 * A number with the document it is and the state that issued it, as a record states them
 * (`CK_*_tax_id_document`, L-8): which document a number is comes from here, never from its shape.
 */
export interface StatedDocument {
  readonly taxId: string | null;
  /** The catalogue's code (`identity_document_types.code`): `RNC`, `CEDULA`, `CUIT`. */
  readonly type: string | null;
  /** ISO 3166-1 alpha-2 of the issuing state, `XX` for a passport. */
  readonly country: string | null;
}

/** Who a document identifies. Ternary, not boolean: a Chilean RUT identifies both. */
export type DocumentAppliesTo = 'individual' | 'company' | 'both';

/** Whether the market requires the document where it is used. Absence of a row means "not issued". */
export type DocumentRequirement = 'required' | 'optional';

/**
 * Where in the product a document is asked for. A Mexican employee is identified by a CURP and a
 * Mexican invoice by an RFC; neither substitutes for the other, and a catalogue with no notion of
 * context would offer the wrong one on each form.
 */
export type DocumentContext = 'payroll' | 'invoicing' | 'registration';

/**
 * How the value is normalised before it is stored and compared. A string union rather than a
 * function because it travels through a database column (`identity_document_types.canonical_form`).
 */
export type CanonicalForm = 'digits' | 'alphanumeric' | 'segmented';

/** A check that takes any string and answers. Total: it never throws. */
export type ChecksumAlgorithm = (value: string) => boolean;

/**
 * One identity document a market issues.
 *
 * A document type is `(country, code)`; everything else is an attribute of that pair. A «cédula»
 * is not one thing: the Dominican one is eleven digits with a Luhn check, the Colombian one six to
 * ten digits with none, and the Costa Rican one a tax identifier.
 */
export interface IdentityDocumentTypeSpec {
  /** ISO 3166-1 alpha-2 of the ISSUING jurisdiction, or `XX` for a supranational document. */
  countryCode: string;
  /** The authority's own code, declared explicitly and never derived from the label. */
  code: string;
  /** Catalogue key. The label is never stored as a word. */
  labelKey: string;
  /**
   * Terminology that must not be translated, because it is what the authority prints on the paper
   * the user copies from. «CUIT» glossed as «tax number» is harder to find, not easier.
   */
  labelVerbatim?: string;
  /** Placeholder. Shaped like a real value, never a real issued identifier. */
  example?: string;
  /** Anchored on both ends. Shape only — the authoritative check is `checksum`, server-side. */
  pattern: string;
  /** Name of a check in the catalogue's algorithms. Null means the pattern is the whole check. */
  checksum: string | null;
  canonicalForm: CanonicalForm;
  appliesTo: DocumentAppliesTo;
  requirement: DocumentRequirement;
  usedFor: readonly DocumentContext[];
  /** At most one default per (country, appliesTo, context). */
  isDefault?: boolean;
  issuingAuthority?: string;
  sortOrder: number;
  /**
   * Kind-specific checks, for an identifier whose company-versus-person distinction lives inside
   * the value: an RFC's length, a CUIT's prefix, a RUC's third digit, a RIF's type letter.
   */
  kindChecksums?: Readonly<Partial<Record<TaxpayerKindValue, string>>>;
  /**
   * This document's code in an electronic-invoicing regime, keyed by a tag the regime owns, so a
   * builder states the buyer's document type without inferring it from the number's length.
   */
  regimeCodes?: Readonly<Record<string, string>>;
}

/** A document as its market declares it: the market's code is implied, so it cannot be mistyped. */
export type MarketIdentityDocument = Omit<IdentityDocumentTypeSpec, 'countryCode'>;

/** One entry of a tax authority's published catalogue. */
export interface FiscalFieldOption {
  /** The code as the authority publishes it. Stored verbatim; it goes on the document. */
  code: string;
  label: string;
  /**
   * Catalogue key of `label` where the label describes an ordinary category the reader needs in
   * their language. Absent for an authority's coded catalogue entry, whose exact wording is what the
   * filing is validated against.
   */
  labelKey?: string;
  /** Restrict the option to one kind of taxpayer, where the catalogue does. */
  appliesTo?: readonly TaxpayerKindValue[];
  /**
   * The first-level division of the address the entry lies in (`MarketProfile.address.divisions`),
   * for a catalogue of places: a Dominican municipality within its province. Such an entry is
   * offered, and accepted, only to a company whose address is in that division; to one whose
   * division is not known, none is.
   */
  division?: string;
  /**
   * An answer that stands alone in a multi-valued field: chosen, it is the only one. Colombia's
   * `R-99-PN` («No aplica – Otros») is what a taxpayer states when it holds none of the other
   * responsibilities (Anexo técnico 1.9, table 13.2.6.1), so a list that names it beside another
   * one contradicts itself.
   */
  exclusive?: boolean;
  /**
   * Offered only beside these answers of another field of the same profile. Mexico's
   * `c_UsoCFDI` lists, per use, the receiver regimes it admits (column «Régimen Fiscal Receptor»):
   * `D01` honorarios médicos is a use of a natural person under 605, 606, 608…, never of a
   * company under 601 (CFDI40161).
   */
  onlyWith?: FiscalOptionCondition;
}

/** The answers of another field an option is offered beside (`FiscalFieldOption.onlyWith`). */
export interface FiscalOptionCondition {
  /** The field it follows, answered before it. */
  key: string;
  /** The answers of that field it is offered beside. */
  codes: readonly string[];
}

/**
 * A fiscal datum the market's authority requires from a taxpayer beyond name, identifier and
 * address: Mexico's `RegimenFiscal`, Argentina's VAT condition and point of sale, Colombia's
 * `responsabilidades fiscales`, Brazil's CRT and state registration. Declared as data so the signup
 * form renders it and the server validates it from one source.
 */
export interface FiscalFieldSpec {
  /** Key under which the answer is stored in `organizations.fiscal_profile`. */
  key: string;
  /** The market's own words for the field. */
  label: string;
  /**
   * Catalogue key of `label` where it describes a kind of value (Tax regime, Point of sale); absent
   * where it is the authority's own term (Ubigeo, Inscrição Estadual), which stays untranslated.
   */
  labelKey?: string;
  /** Shown under the field. Explains why the authority needs it. */
  help?: string;
  /** Catalogue key of `help`. An explanation nobody can read explains nothing. */
  helpKey?: string;
  required: boolean;
  type: 'select' | 'text';
  /** True when the authority admits several answers at once (Colombia's responsibilities). */
  multiple?: boolean;
  /** For `select`. Codes are the authority's own, unless `hideCodes`. */
  options?: readonly FiscalFieldOption[];
  /**
   * The codes say nothing to whoever answers: they are the product's (`MOVABLE_RENTAL`), or repeat
   * the answer (`SI`). They are stored and sent as any other, and no screen shows them; an
   * authority's published code is shown beside its label, because people know it by that code.
   */
  hideCodes?: boolean;
  /** For `text`. Anchored on both ends by the validator. */
  pattern?: string;
  /** Placeholder, and the shape a support agent will recognise. */
  example?: string;
  /** Restrict the whole field to one kind of taxpayer. */
  appliesTo?: readonly TaxpayerKindValue[];
  /**
   * Buyer fields only. `identified`: `required` binds a buyer that states a tax ID, and the field
   * is optional to one that states none. Where every document of the market names its buyer's tax
   * ID — every Chilean DTE names a RUT — a buyer without one is issued nothing that reads the
   * answer, its «Consumidor final» included, and is not made to invent one (L-8b3c). A buyer with
   * one answers it before it is saved, and a document is never numbered without it.
   */
  requiredOf?: 'identified';
  /**
   * Whether the field is answered follows another answer of the same profile, as the authority
   * rules it: Brazil's buyer states its Inscrição Estadual as a contribuinte de ICMS (`indIEDest`
   * 1), must not state one as a contribuinte isento (2), and may as a não contribuinte (9), in the
   * same document (L-8b3d). With it, `required` says nothing: the other answer decides.
   */
  dependsOn?: FiscalFieldDependency;
  /**
   * The authority asks it of every DOCUMENT, not once of the taxpayer: the Dominican
   * `TipoIngresos` is a field of each e-CF and of each line of the 607, and one company can issue
   * operations income and a lease in the same month (audit 2026-12-13, F-06). The taxpayer's answer
   * is then the default a document starts with; each document may state its own, and the value it
   * was issued with is frozen on it (`fiscal_attributes`), so the document transmitted and the
   * returns that list it later read the same answer whatever the profile says by then.
   */
  documentLevel?: boolean;
}

/** How a fiscal field follows another answer of its profile (`FiscalFieldSpec.dependsOn`). */
export interface FiscalFieldDependency {
  /** The field whose answer decides: a `select` of the same profile. */
  key: string;
  /** The field is required when that answer is one of these codes. */
  requiredFor: readonly string[];
  /** The field must be left unanswered when that answer is one of these codes. */
  refusedFor: readonly string[];
}

export interface MarketIdentity {
  /** Every identity document the market issues. The passport is offered everywhere by the catalogue. */
  documents: readonly MarketIdentityDocument[];
  /**
   * The checks this market's documents cite, by name. Names are persisted in
   * `identity_document_types.checksum`, so renaming one orphans every row that cites it: they are
   * prefixed with the market's code and treated as a column name.
   */
  checksums: Readonly<Record<string, ChecksumAlgorithm>>;
  /**
   * The checks among `checksums` that test structure only (length, shape, assigned prefixes) and
   * carry no check digit. A form may only claim what is actually checked.
   */
  structuralChecks: readonly string[];
  /** Registration data the authority requires. Empty where it requires none. */
  fiscalFields: readonly FiscalFieldSpec[];
  /**
   * What the authority has the issuer state about its BUYER on a document, beyond the buyer's name,
   * document and address: AFIP's `CondicionIVAReceptorId` (RG 5616). A fact about the buyer, not
   * about one sale, so it is answered once on the customer (`customers.fiscal_profile`), checked
   * against these fields with the customer's kind of person, and frozen on each document with the
   * rest of the buyer (`invoices.customer_fiscal_profile`), so a document re-sent later states what it
   * was issued with. A required field the document's buyer does not answer stops the document
   * before it is numbered, naming the field: a code is never supplied for the buyer. Empty where the
   * authority asks nothing more of the buyer.
   */
  buyerFiscalFields: readonly FiscalFieldSpec[];
  /**
   * The code this market's e-invoicing regime gives a document no single state issues — a
   * passport — by document code, then by regime tag. A passport is `06` to one authority and `41`
   * to another; the passport itself names neither, the markets do.
   */
  supranationalRegimeCodes: Readonly<Record<string, Readonly<Record<string, string>>>>;
}
