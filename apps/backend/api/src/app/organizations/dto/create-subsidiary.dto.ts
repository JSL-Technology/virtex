import { IsEnum, IsString, IsNotEmpty, IsNumber, IsOptional, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';
import { TaxpayerKind } from '../../markets';

export class CreateSubsidiaryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  legalName: string;

  @IsString()
  @IsNotEmpty()
  taxId: string;

  /**
   * A juridical or a natural person, as a signup states it: it selects the scheme `taxId` is
   * checked against and what the subsidiary's documents say of their issuer
   * (`CK_organizations_taxpayer_kind`).
   */
  @IsEnum(TaxpayerKind, { message: 'validation.taxpayer_kind.state_company_or_individual' })
  taxpayerKind: TaxpayerKind;

  /** ISO 3166-1 alpha-2: the subsidiary's jurisdiction decides its fiscal rules (QA A-16). */
  @IsString()
  @Matches(/^[A-Za-z]{2}$/, { message: 'organizations.subsidiary_country_code' })
  country: string;

  @IsNumber()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(100, { message: 'validation.constraints.max|{"max":100}' })
  ownership: number;
}

/**
 * What the group records about a subsidiary after it is created: how much it owns, since when, at
 * what cost, against which investment account — and when control ended. Consolidation reads all of
 * it; without the acquisition date it can only warn that pre-acquisition equity cannot be separated.
 */
export class UpdateSubsidiaryDto {
  @IsNumber()
  @IsOptional()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(100, { message: 'validation.constraints.max|{"max":100}' })
  ownership?: number;

  @ValidateIf((_, value) => value !== null)
  @IsIsoDate()
  @IsOptional()
  acquisitionDate?: string | null;

  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  acquisitionCost?: number | null;

  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  @IsOptional()
  investmentAccountId?: string | null;

  @ValidateIf((_, value) => value !== null)
  @IsIsoDate()
  @IsOptional()
  controlEndedOn?: string | null;
}

/**
 * Bring an organization that already exists under this one: an acquisition (FINB-35). Until now a
 * subsidiary could only be created empty, so a company bought with years of books could not be
 * consolidated at all.
 */
export class LinkSubsidiaryDto {
  @IsUUID()
  organizationId: string;

  @IsNumber()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(100, { message: 'validation.constraints.max|{"max":100}' })
  ownership: number;

  @ValidateIf((_, value) => value !== null)
  @IsIsoDate()
  @IsOptional()
  acquisitionDate?: string | null;

  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  acquisitionCost?: number | null;

  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  @IsOptional()
  investmentAccountId?: string | null;
}
