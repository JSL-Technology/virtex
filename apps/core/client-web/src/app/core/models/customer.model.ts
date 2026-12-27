import type { CustomerStatusValue } from '@virtex/shared/types';

// app/core/models/customer.model.ts
export interface Customer {
  id: string;
  companyName: string;
  /** The company's «Consumidor final»: seeded with the company, never deleted. */
  isFinalConsumer?: boolean;
  /** `INACTIVE` is what a customer documents still name becomes instead of being deleted (QA A-08). */
  status?: CustomerStatusValue;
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
  city?: string;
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
  /** The tax regime of its own they are under, by a code of the market's; null under the ordinary one. */
  taxRegime?: string | null;
  /** The terms as they are printed on the document: "Neto 30", "Contado". */
  paymentTerms?: string | null;
  /**
   * How many days after issue this customer's invoices fall due.
   *
   * Null leaves the organization's default in force; zero means due on receipt. Without it every
   * invoice opened due on the day it was issued, and the ageing report called it overdue the next
   * morning.
   */
  paymentTermDays?: number | null;
  /** The price list this customer buys at; null: the default list for the currency (FAC-PL-01). */
  priceListId?: string | null;
  /** Whether the company's automatic payment reminders go to this customer. */
  automaticReminders?: boolean;
  totalBilled: number;
  createdAt: Date;
  updatedAt: Date;
  organizationId: string;
}