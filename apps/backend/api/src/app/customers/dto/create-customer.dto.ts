import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsISO31661Alpha2,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BlankToUndefined, IsPhoneLike } from '../../common/transformers/blank-to-undefined.transformer';
import { TaxpayerType } from '../../markets';
import { CustomerStatus } from '../entities/customer.entity';

export class CreateCustomerDto {
  @BlankToUndefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  companyName: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  contactPerson?: string;

  /**
   * Optional, as the supplier's has always been.
   *
   * Requiring it did not produce email addresses; it produced `ventas@example.com` typed to get
   * past the field — which is worse than an empty column, because the next invoice run sends to
   * it. See the `CustomerContactOptional` migration.
   */
  @BlankToUndefined()
  @IsEmail()
  @IsOptional()
  email?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @IsPhoneLike()
  phone?: string;

  /**
   * The customer's fiscal identifier.
   *
   * Shape and check digit are NOT asserted here. Which rule applies depends on
   * `identityDocumentTypeCode` and on a country, and a synchronous decorator can reach neither.
   * `CustomersService` validates it against the catalogue, and — unlike before, when this carried
   * `@IsString()` and nothing else — a wrong one is now refused rather than stored.
   */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  taxId?: string;

  /**
   * Which identifier `taxId` is: `RNC`, `CEDULA`, `NIT`, `CNPJ`, `CPF`…
   *
   * Optional. Omitted, the catalogue's default for the resolved country decides, which is what a
   * domestic customer in a single-identifier market (Colombia, Chile, Peru) will always want.
   */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @Length(1, 32)
  identityDocumentTypeCode?: string;

  /**
   * The issuing country of that document — the CUSTOMER's, not the tenant's.
   *
   * An exporter's customers are abroad by definition. Defaults to the tenant's country.
   */
  @BlankToUndefined()
  @IsISO31661Alpha2()
  @IsOptional()
  identityDocumentCountry?: string;

  /**
   * The buyer's fiscal classification, which decides what they withhold at source.
   *
   * Assigned by the tax authority — a withholding agent is one because it appears on a published
   * list — so it is stated rather than inferred. Absent, nothing is withheld automatically and a
   * document that withholds has to justify itself.
   */
  @BlankToUndefined()
  @IsEnum(TaxpayerType)
  @IsOptional()
  taxpayerType?: TaxpayerType;

  /**
   * The tax regime of its own the customer is under, by a code of the market's; absent or null under the
   * ordinary one. Checked against the market's list by the service.
   */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(24, { message: 'validation.constraints.max_length|{"max":24}' })
  taxRegime?: string | null;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  address?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  city?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  stateOrProvince?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  postalCode?: string;

  @IsString()
  @IsNotEmpty()
  country: string;

  @IsNumber()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  totalBilled?: number;

  /** The terms as they are printed on the document: "Neto 30", "Contado". */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(60, { message: 'validation.constraints.max_length|{"max":60}' })
  paymentTerms?: string;

  /**
   * How many days after issue this customer's invoices fall due.
   *
   * Null leaves the organization's own default in force; zero means due on receipt, which is a
   * real answer and not the same as "not set".
   */
  // A cell of an imported file is text. A field that also takes null declares no type to convert it
  // to, so the import refused every CSV that filled this column, its own template included.
  @Transform(({ value }) => (typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value))
  @IsInt()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(365, { message: 'validation.constraints.max|{"max":365}' })
  @IsOptional()
  paymentTermDays?: number | null;

  /**
   * Active or inactive. A customer that documents still name cannot be deleted, and deactivating
   * it is the alternative the delete dialog offers (QA A-08), so the API has to accept it.
   */
  @IsOptional()
  @IsEnum(CustomerStatus)
  status?: CustomerStatus;

  /**
   * The price list this customer buys at; `null` clears it and the default list for the
   * document's currency applies (FAC-PL-01).
   */
  @IsOptional()
  @IsUUID()
  priceListId?: string | null;

  /** Whether the company's automatic payment reminders go to this customer (default: they do). */
  @IsOptional()
  @IsBoolean({ message: 'validation.constraints.is_boolean' })
  automaticReminders?: boolean;
}
