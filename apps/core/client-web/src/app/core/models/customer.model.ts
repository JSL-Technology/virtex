// app/core/models/customer.model.ts
export interface Customer {
  id: string;
  companyName: string;
  /** The company's «Consumidor final»: seeded with the company, never deleted. */
  isFinalConsumer?: boolean;
  /** `INACTIVE` is what a customer documents still name becomes instead of being deleted (QA A-08). */
  status?: 'LEAD' | 'ACTIVE' | 'INACTIVE' | 'ON_HOLD';
  contactPerson?: string;
  email: string;
  phone: string;
  taxId?: string;
  /**
   * Which identifier `taxId` holds — `RNC`, `CEDULA`, `NIT`, `CNPJ`… from the catalogue.
   *
   * The field used to be untyped, so a Dominican company's RNC and a Dominican person's cédula
   * were the same column with nothing to tell them apart — while the e-CF built from the record
   * has to state which it is.
   */
  identityDocumentTypeCode?: string | null;
  /** The issuing country of that document: the CUSTOMER's, which for an exporter is not ours. */
  identityDocumentCountry?: string | null;
  address?: string;
  /** The parts of the street line the customer's country states apart (Brazil's número, complemento, bairro). */
  addressNumber?: string | null;
  addressComplement?: string | null;
  addressDistrict?: string | null;
  city?: string;
  /** The authority's code of the locality, where the customer's country codes them (Brazil's IBGE município). */
  localityCode?: string | null;
  stateOrProvince?: string;
  postalCode?: string;
  country: string;
  /**
   * The buyer's fiscal classification, which decides what they withhold at source.
   *
   * The form has offered it for some time and the model never declared it, so every screen that
   * read it had to cast.
   */
  taxpayerType?: string | null;
  /** A company or a natural person (L-8b2); stated whenever there is a tax id. */
  taxpayerKind?: 'company' | 'individual' | null;
  /** The tax regime of its own they are under, by a code of the market's; null under the ordinary one. */
  taxRegime?: string | null;
  /**
   * What the buyer answers of the fiscal data the company's authority has it state about a buyer,
   * by the market's keys and codes (L-8b3b): AFIP's receiver VAT condition. Sent whole: it
   * replaces what the customer answered before.
   */
  fiscalProfile?: Record<string, string | string[]>;
  /**
   * The company payment term this customer's documents fall due under (ARQ-11); null: the company
   * default. It replaces a sentence and a number of days that nothing kept consistent.
   */
  paymentTermId?: string | null;
  /** The price list this customer buys at; null: the default list for the currency (FAC-PL-01). */
  priceListId?: string | null;
  /** Whether the company's automatic payment reminders go to this customer. */
  automaticReminders?: boolean;
  totalBilled: number;
  createdAt: Date;
  updatedAt: Date;
  organizationId: string;
}
