import {
  IsUUID,
  ValidateIf,
  Matches,
  IsEmail,
  IsEnum,
  IsISO31661Alpha2,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Length,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { BlankToUndefined, IsPhoneLike } from '../../common/transformers/blank-to-undefined.transformer';
import { TaxpayerType } from '../../markets';
import { SupplierStatus } from '../entities/supplier.entity';

export class CreateSupplierDto {
  @BlankToUndefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  name: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  contactPerson?: string;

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
   * The supplier's fiscal identifier.
   *
   * Shape and check digit are NOT asserted here: which rule applies depends on
   * `identityDocumentTypeCode` and on a country, neither of which a synchronous decorator can
   * reach. `SuppliersService` validates it against the catalogue. It previously carried
   * `@IsString()` and nothing else, so a mistyped RNC was stored and surfaced when the 606 filing
   * built from it was rejected.
   */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  taxId?: string;

  /** Which identifier `taxId` is: `RNC`, `CEDULA`, `NIT`, `CNPJ`… The catalogue's default if omitted. */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @Length(1, 32)
  identityDocumentTypeCode?: string;

  /** The issuing country of that document — the SUPPLIER's. Defaults to the supplier's country. */
  @BlankToUndefined()
  @IsISO31661Alpha2()
  @IsOptional()
  identityDocumentCountry?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  address?: string;

  /**
   * ISO 3166-1 alpha-2. Tells a domestic purchase from a payment abroad, which the 609 reports
   * separately. The column existed and no DTO carried it, so the form could never set it.
   */
  @BlankToUndefined()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsOptional()
  // Upper-cased, the form the column holds (`CK_suppliers_country`): `do` is the same country, and
  // two letters that name none (`ZZ`) are refused, as the document's country is.
  @IsISO31661Alpha2()
  country?: string;

  /**
   * The supplier's fiscal classification, which decides what we withhold when we pay them.
   *
   * Assigned by the tax authority and recorded by the tenant. Absent, nothing is withheld
   * automatically, and a bill that withholds has to justify itself.
   */
  @BlankToUndefined()
  @IsEnum(TaxpayerType)
  @IsOptional()
  taxpayerType?: TaxpayerType;

  /**
   * The tax regime of its own the supplier is under, by a code of the market's; absent or null under the
   * ordinary one. Checked against the market's list by the service.
   */
  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(24, { message: 'validation.constraints.max_length|{"max":24}' })
  taxRegime?: string | null;

  // ── Commercial terms (audit 2026-11-07, CMP-17) ─────────────────────────────

  /**
   * The payment term this supplier's documents fall due under (ARQ-11): one of the company's terms,
   * with its installments and early-payment discount. `null` leaves the company's default term in
   * force. It replaces a free-text description and a number of days that nothing kept consistent:
   * the text said "Neto 30" while the days said 15, and documents followed whichever field the
   * screen that made them happened to read.
   */
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  @IsOptional()
  paymentTermId?: string | null;

  @Matches(/^[A-Z]{3}$/, { message: 'validation.currency_code' })
  @IsOptional()
  currencyCode?: string | null;

  /** One of the tenant's accounts; checked to belong to it. */
  @IsUUID()
  @IsOptional()
  defaultExpenseAccountId?: string | null;

  @IsEnum(SupplierStatus)
  @IsOptional()
  status?: SupplierStatus;

  /** Required when blocking: why bills and payments to this supplier are stopped. */
  @IsString()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  @IsOptional()
  blockedReason?: string | null;
}