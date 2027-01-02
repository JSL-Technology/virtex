import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';
import { FiscalEnvironment } from '../entities/fiscal-regime-settings.entity';

/**
 * The tenant's operational configuration for their market's e-invoicing regime.
 *
 * Every field is optional because the seven regimes need different subsets and asking a Chilean
 * tenant for an IBGE municipality code would be nonsense. What is NOT optional is the refusal
 * downstream: each adapter names exactly what it is missing when it cannot build, rather than
 * emitting a document with a blank where a mandatory element goes.
 */
/** The environment a company moves to (audit 2026-12-13, F-01). */
export class SetFiscalEnvironmentDto {
  @IsEnum(FiscalEnvironment)
  environment!: FiscalEnvironment;
}

export class UpsertFiscalRegimeSettingsDto {
  /**
   * Production or the authority's certification environment.
   *
   * Defaults to certification on the entity, deliberately: a tenant who has uploaded a certificate
   * but not passed homologation should be sending to the test environment, and a default of
   * production would have them filing documents with legal effect on their first attempt.
   */
  @IsEnum(FiscalEnvironment)
  @IsOptional()
  environment?: FiscalEnvironment;

  /** Ecuador: the SRI's three-digit establishment. */
  @IsString()
  @Matches(/^\d{3}$/, { message: 'einvoicing.establishment_must_three_digits' })
  @IsOptional()
  establishment?: string;

  /** Ecuador: the SRI's three-digit emission point. */
  @IsString()
  @Matches(/^\d{3}$/, { message: 'einvoicing.emission_point_must_three_digits' })
  @IsOptional()
  emissionPoint?: string;

  /**
   * Ecuador: eight digits the issuer chooses, part of the clave de acceso.
   *
   * Which is why the length is enforced here rather than padded later: a seven-digit code padded to
   * eight silently produces a different key than the one the taxpayer believes they issued under.
   * Brazil's NF-e draws its own for each document (rule B03-10, `drawNfeNumericCode`).
   */
  @IsString()
  @Matches(/^\d{8}$/, { message: 'einvoicing.numeric_code_must_exactly_eight_digits' })
  @IsOptional()
  numericCode?: string;

  /** Brazil: IBGE code of the issuer's state, two digits. */
  @IsString()
  @Matches(/^\d{2}$/, { message: 'einvoicing.state_ibge_code_must_two_digits' })
  @IsOptional()
  stateCode?: string;

  /** Brazil: IBGE code of the issuing municipality, seven digits. */
  @IsString()
  @Matches(/^\d{7}$/, { message: 'einvoicing.municipality_ibge_code_must_seven_digits' })
  @IsOptional()
  municipalityCode?: string;

  /** Colombia: the invoicing resolution the ranges were granted by. */
  @IsString()
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  @IsOptional()
  resolutionNumber?: string;

  /** Chile: the optional city of origin the DTE states beside its comuna (`CiudadOrigen`, 20). */
  @IsString()
  @MaxLength(20, { message: 'validation.constraints.max_length|{"max":20}' })
  @IsOptional()
  originCity?: string;

  /**
   * Chile: `NroResol` — the number of the resolution by which the SII authorised the company to
   * issue DTE, as the SII publishes it among the company's data in its environment (F-48). Up to six
   * digits (`NroResolType`). Given with its date, or cleared with it (`null`).
   */
  @IsInt({ message: 'validation.constraints.is_int' })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(999_999, { message: 'validation.constraints.max|{"max":999999}' })
  @IsOptional()
  issuerResolutionNumber?: number | null;

  /** Chile: `FchResol` — the date of that resolution: `YYYY-MM-DD`, and a day that exists. */
  @IsIsoDate({ message: 'validation.constraints.is_iso_date' })
  @IsOptional()
  issuerResolutionDate?: string | null;

  /**
   * The company's electronic receptor requires its counterparties to authenticate first (a token
   * from its authentication service). Only where the market's receptor offers one, and only once
   * declared to the authority.
   */
  @IsBoolean()
  @IsOptional()
  inboundAuthentication?: boolean;
}

/**
 * A range of document numbers the authority authorised.
 *
 * This is the form that unblocks invoicing in six markets: without a row there is no number to
 * assign, and the product refuses to issue — correctly, but with no way out except SQL.
 */
export class RegisterFiscalRangeDto {
  /**
   * The authority's own document-type code (`B01`, `01`, `33`, `55`). Its meaning — whether the
   * market publishes it, whether its ranges expire, which series it takes — is checked against the
   * market's catalogue when the range is registered; the border checks only its shape.
   */
  @IsString()
  @MaxLength(8, { message: 'validation.constraints.max_length|{"max":8}' })
  @Matches(/^[A-Za-z0-9]+$/, { message: 'invoices.document_type_may_contain_only_letters' })
  documentType!: string;

  /**
   * The series the numbers belong to, as the authority's act states it: `F001`, a resolution
   * prefix, `001-001`, a série. Empty where the market numbers without one.
   */
  @IsString()
  @MaxLength(16, { message: 'validation.constraints.max_length|{"max":16}' })
  @IsOptional()
  series?: string;

  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  startsAt!: number;

  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  endsAt!: number;

  /**
   * When the authorisation expires, `YYYY-MM-DD`, where the market time-boxes it. Required for a
   * type whose ranges the authority dates (the catalogue's `expirationRequired`): a range without
   * its end date would never stop being used, and the documents numbered after it lapses are
   * rejected.
   */
  @IsISO8601({ strict: true })
  @IsOptional()
  validUntil?: string;

  /** The administrative act that granted the range: resolution number, CAF id, authorisation. */
  @IsString()
  @MaxLength(128, { message: 'validation.constraints.max_length|{"max":128}' })
  @IsOptional()
  authorizationCode?: string;

  /**
   * The material the authority issued with the range: the SII's authorisation of folios (the
   * `AUTORIZACION` file) in Chile, the ClaveTécnica in Colombia. Required in those markets and
   * refused in the others; which of the two it is, is the market's fact (`rangeSecret`), so it is
   * not asked for.
   *
   * Encrypted before it reaches a column, and never returned by any read endpoint. Anyone holding
   * a CAF's key can stamp documents in the taxpayer's name, and anyone holding a technical key can
   * compute a CUFE the DIAN accepts as theirs.
   */
  @IsString()
  @Length(1, 100_000)
  @IsOptional()
  secret?: string;
}

/** Put a range back in force, or retire it. A boolean, not a truthy field: `"false"` is not false. */
export class SetFiscalRangeActiveDto {
  @IsBoolean()
  isActive!: boolean;
}

/**
 * The tenant's channel to its authority or authorised agent (FAC-EINV-04). The credential is
 * write-only: it is encrypted on arrival and no response ever contains it.
 */
export class UpsertTransmissionSettingsDto {
  /** HTTPS, public address, ≤ 512 characters; checked again on every connection. `null` clears it. */
  @IsOptional()
  @IsString()
  @MaxLength(512)
  @Matches(/^https:\/\//, { message: 'validation.https_url_required' })
  transmissionEndpoint?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  @Matches(/^https:\/\//, { message: 'validation.https_url_required' })
  statusEndpoint?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  soapAction?: string | null;

  @IsOptional()
  @IsEnum(['BEARER', 'BASIC'] as const)
  credentialScheme?: 'BEARER' | 'BASIC' | null;

  /** A token (BEARER) or `user:password` (BASIC). `null` removes it. */
  @IsOptional()
  @IsString()
  @Length(1, 4096)
  credential?: string | null;
}
