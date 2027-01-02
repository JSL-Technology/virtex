import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsISO31661Alpha2,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ValidateIf,
  Length,
  MaxLength,
  Min,
} from 'class-validator';
import { BlankToUndefined, IsPhoneLike } from '../../common/transformers/blank-to-undefined.transformer';
import { TaxpayerKind, TaxpayerType } from '../../markets';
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
   * Whether the customer is a company or a natural person (L-8b2). Asked when the document is one
   * issued to both — a NIT, a RUC, a foreign tax number — and the classification does not say it;
   * a document issued to one kind (an RNC, a passport) answers it, and a contradiction is refused.
   */
  @BlankToUndefined()
  @IsEnum(TaxpayerKind)
  @IsOptional()
  taxpayerKind?: TaxpayerKind;

  /**
   * The tax regime of its own the customer is under, by a code of the market's; absent or null under the
   * ordinary one. Checked against the market's list by the service.
   */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(24, { message: 'validation.constraints.max_length|{"max":24}' })
  taxRegime?: string | null;

  /**
   * What the customer answers of the fiscal data its company's authority has the company state about
   * a buyer (`MarketIdentity.buyerFiscalFields`, L-8b3b): AFIP's receiver VAT condition. Keys and
   * codes are checked by the service against the company's market, with the customer's kind of
   * person; a required one is asked when the customer is created.
   */
  @IsOptional()
  @IsObject()
  fiscalProfile?: Record<string, unknown>;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  address?: string;

  /**
   * The parts of the street line the customer's country states apart from it, and its locality by
   * the authority's code: Brazil's `nro`, `xCpl`, `xBairro` and IBGE município. Judged with the rest
   * of the address by the model of the customer's country (`storedAddress`).
   */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(60, { message: 'validation.constraints.max_length|{"max":60}' })
  addressNumber?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(60, { message: 'validation.constraints.max_length|{"max":60}' })
  addressComplement?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(60, { message: 'validation.constraints.max_length|{"max":60}' })
  addressDistrict?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  city?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(12, { message: 'validation.constraints.max_length|{"max":12}' })
  localityCode?: string;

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

  /**
   * The customer's country, ISO 3166-1 alpha-2, stored in capitals: its address follows that
   * country's model (`CHK_customers_country_iso`). It was any non-empty text, and the document a
   * customer was issued kept a country only where the text happened to be a code.
   */
  @IsString()
  @IsNotEmpty()
  @IsISO31661Alpha2()
  country: string;

  @IsNumber()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  totalBilled?: number;

  /**
   * The payment term this customer's documents fall due under (ARQ-11): one of the company's terms,
   * with its installments and early-payment discount. `null` leaves the company's default term in
   * force. It replaces a free-text description and a number of days that nothing kept consistent:
   * the text said "Neto 30" while the days said 15, and documents followed whichever field the
   * screen that made them happened to read.
   */
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  @IsOptional()
  paymentTermId?: string | null;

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
