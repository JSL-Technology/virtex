import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { NAME_CORRECTION_STATUSES, NameCorrectionStatus } from '../entities/taxpayer-registry-correction.entity';
import type { TaxpayerRegistryMode } from '../entities/taxpayer-registry-settings.entity';

const trimmed = Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

/** What comes beside the file. */
export class ReceiveTaxpayerRegistryDto {
  /** The day the authority wrote it, when the archive does not say or says another. */
  @IsOptional()
  @IsIsoDate()
  publishedOn?: string;
}

/** Why a person decided what they decided. Kept with the decision, for whoever asks later. */
export class RegistryDecisionDto {
  @trimmed
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason: string;
}

export class ConfigureTaxpayerRegistryDto {
  @IsOptional()
  @IsIn(['OBSERVE', 'ACTIVE'])
  mode?: TaxpayerRegistryMode;

  @IsOptional()
  @IsBoolean()
  stopSuspendedIssuer?: boolean;

  @IsOptional()
  @IsBoolean()
  showIndividualNames?: boolean;

  /** In basis points of the taxpayers in force: 10 is 0.1 %. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  maxRemovedBp?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  maxStatusChangedBp?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  maxNameChangedBp?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  maxAddedBp?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  warnAfterDays?: number;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(365)
  alertAfterDays?: number;

  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(3_650)
  individualHistoryDays?: number;

  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(3_650)
  sourceFileDays?: number;
}

export class ConfigureRegistrySourceDto {
  /** Whether the platform brings this file on its own. */
  @IsBoolean()
  enabled: boolean;
}

export class CorrectionsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(NAME_CORRECTION_STATUSES)
  status?: NameCorrectionStatus;
}

export class ProposeNameDto {
  @IsString()
  @Matches(/^[0-9A-Za-z-]{4,20}$/)
  taxId: string;

  @trimmed
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  name: string;

  @trimmed
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason: string;
}

export class DecideNameDto {
  @IsIn(['APPROVED', 'DECLINED', 'WITHDRAWN'])
  decision: 'APPROVED' | 'DECLINED' | 'WITHDRAWN';
}

export class LookUpTaxpayersDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  taxIds: string[];
}

export class FindCompaniesQueryDto {
  @trimmed
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  name: string;
}
