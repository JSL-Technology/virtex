/**
 * Who a market is: the facts every screen and every document needs before anything fiscal.
 *
 * Part of the market contract (`docs/ARQUITECTURA_MERCADOS.md`). A market's `profile.ts` answers
 * every field; nothing here may be left for a caller to default, because a default is always some
 * other country's answer.
 */
import type { AddressPartName } from '@virtex/shared/types';

/** A first-level division, coded as the market's e-invoicing schemas require. */
export interface AdministrativeDivision {
  /** Official code as it appears in the tax authority's catalogue. */
  code: string;
  name: string;
}

/**
 * The parts of a street line that some markets' documents state apart from the street itself. One
 * list, the shared contract's, which the forms draw the same parts from.
 */
export { ADDRESS_PARTS } from '@virtex/shared/types';
export type AddressPart = AddressPartName;

/** How a market's documents read one part of the street line. */
export interface AddressPartSpec {
  /** The market's own word: «Número», «Complemento», «Bairro». */
  label: string;
  /** Catalogue key of the word, for a reader in another language. */
  labelKey: string;
  /** The longest value the market's documents admit; a longer one cannot be stated. */
  maxLength: number;
  /** The company's own address must state it: the NF-e has no issuer without `nro` or `xBairro`. */
  required: boolean;
}

/** One locality of an authority's catalogue: a Brazilian município. */
export interface MarketLocality {
  /** The authority's code, as its documents state it (`3550308`). */
  code: string;
  /** The catalogue's name, as its documents state it (`São Paulo`). */
  name: string;
  /** The code of the first-level division it lies in (`MarketAddressModel.divisions`). */
  division: string;
}

/** The localities of a market whose documents name one by the authority's code. */
export interface MarketLocalityCatalogue {
  /** Who publishes the codes: «IBGE». */
  authority: string;
  /** The shape of every code, anchored on both ends. The database checks it too. */
  codePattern: string;
  /**
   * The division a code lies in, by its leading digits, every key of one length: the IBGE's `35…`
   * is São Paulo. It is how the database checks a locality against its address's division
   * without a copy of the catalogue.
   */
  divisionByPrefix: Readonly<Record<string, string>>;
  /** The locality of a code, or null where the catalogue has none by it. */
  byCode(code: string): MarketLocality | null;
  /** A division's localities, by name as a reader looks for one; none for a division not there. */
  of(division: string): readonly MarketLocality[];
}

/** How an address is written in the market. */
export interface MarketAddressModel {
  /**
   * What the first-level division is called locally: State, Provincia, Departamento, Região. The
   * market's own word; `fiscal.labels.*` translates the generic ones for a reader in another
   * language.
   */
  divisionLabel: string;
  /** Catalogue key of `divisionLabel` where the word is generic vocabulary (Province, State). */
  divisionLabelKey?: string;
  /** First-level divisions, where the market's e-invoicing requires a coded value. */
  divisions?: readonly AdministrativeDivision[];
  /**
   * The unit an address names below the division, where the market's documents read it by the
   * market's own name and not as a city: Chile's comuna, which the SII requires on a factura
   * (`CmnaRecep`, `CmnaOrigen`) while the city is optional. Where it is declared, the address's
   * locality line IS that unit — the forms ask for it by this name, and the documents write what
   * was answered — instead of a builder reading a city as a comuna. Absent where the locality is
   * the city.
   */
  locality?: {
    /** The market's own word: «Comuna», «Município». */
    label: string;
    /** Catalogue key of the word, for a reader in another language. */
    labelKey: string;
    /**
     * The authority's catalogue of localities, where the market's documents name one by its code:
     * the IBGE's municipalities, which the NF-e states as `cMun` beside `xMun`. Where it is
     * declared, an address names its locality by the code, and its name is the catalogue's; a
     * city typed as text names nothing the documents can state.
     */
    catalogue?: MarketLocalityCatalogue;
  };
  /**
   * The parts of the street line the market's documents state on their own, beside the street:
   * the NF-e's `nro`, `xCpl` and `xBairro`. A part a market does not declare is not stored for an
   * address of that market (`CHK_*_address_parts_market`).
   */
  parts?: Readonly<Partial<Record<AddressPart, AddressPartSpec>>>;
  /** The longest street line the market's documents admit: the NF-e's `xLgr` holds 60. */
  streetMaxLength?: number;
  postalCodeLabel: string;
  /** Catalogue key of `postalCodeLabel` where it is generic; a local name (CEP, ZIP code) has none. */
  postalCodeLabelKey?: string;
  postalCodePattern?: string;
  postalCodeRequired: boolean;
}

/** The statutory language of a market's books and documents. */
export type BooksLanguage = 'es' | 'en' | 'pt';

/** How numbers and dates are written in the market. */
export interface MarketFormats {
  /** `dd/MM/yyyy`, `MM/dd/yyyy`, `dd-MM-yyyy`. */
  date: string;
  thousandSeparator: string;
  decimalSeparator: string;
}

/** Placeholders a form shows: the market's own shapes, never another country's. */
export interface MarketExamples {
  /** A city of the market, as written there. */
  city: string;
  /** A postal code in the market's format, or null where the market has none. */
  postalCode: string | null;
  /** A phone number in national notation. */
  phone: string;
}

export interface MarketProfile {
  /** The market's name in its own language. */
  name: string;
  /** ISO 4217 of the market's legal tender. */
  currency: string;
  /** BCP 47, for number and date formatting and for the regional wording patch. */
  locale: string;
  /**
   * The language a new company's ledger, journals and seeded names are written in. It must be the
   * language of `locale`; `market-catalogue.spec.ts` checks it.
   */
  booksLanguage: BooksLanguage;
  /**
   * IANA time zone of the market's fiscal day. A signature time, an emission date and the cut-off
   * of a monthly return are statements about local time in the issuer's country, and the server
   * runs in UTC. A market spanning several zones carries its commercial centre's; a company in
   * another one overrides it on `organizations.timezone`.
   */
  timeZone: string;
  /** E.164 calling code, without the leading '+'. */
  callingCode: string;
  /** The tax authority as it names itself: `DGII`, `SAT`, `IRS`, `Receita Federal`. */
  fiscalAuthority: string;
  address: MarketAddressModel;
  formats: MarketFormats;
  examples: MarketExamples;
  /**
   * What the product offers in the market, disclosed before payment.
   *
   *  - `available` — the market's fiscal documents are built, sealed and transmitted by the product
   *                  (the last step needs the taxpayer's own credentials, as everywhere).
   *  - `preview`   — everything else works (accounting, inventory, purchasing, payroll, reports),
   *                  and the disclosure says what does not.
   *
   * `preview` deliberately does not block signup: the customer can use the product and knows what
   * they are buying.
   */
  marketStatus: 'available' | 'preview';
}
