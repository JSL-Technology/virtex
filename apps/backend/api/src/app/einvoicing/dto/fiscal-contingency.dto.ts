import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { IsListPosition } from '../../common/validators/is-list-position.validator';
import { MAX_BATCH, MAX_PAGE, REPLACEMENT_STATES, ReplacementState } from '../services/contingency-paper-documents';
import { FiscalContingencyScope } from '../entities/fiscal-contingency.entity';

/** A contingency declared to the authority (Decreto 587-24, art. 40.2), as the company records it. */
export class DeclareFiscalContingencyDto {
  @IsEnum(FiscalContingencyScope)
  scope: FiscalContingencyScope;

  /** The branches that cannot issue electronically, for a PARTIAL contingency. */
  @ValidateIf((dto: DeclareFiscalContingencyDto) => dto.scope === FiscalContingencyScope.PARTIAL || dto.branchIds !== undefined)
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  branchIds?: string[];

  /** «Descripción», as declared in the Oficina Virtual. */
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  reason: string;

  /** What the authority returned when it was declared. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  authorityReference?: string;

  /** When it was declared to the authority; now when absent. */
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startedAt?: Date;
}

export class EndFiscalContingencyDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  /** When its end was declared to the authority; now when absent. */
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endedAt?: Date;
}

/** The pre-printed document to replace: exactly one of the four (`einvoicing.replacement_names_one_document`). */
export class ReplacePaperDocumentDto {
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @IsOptional()
  @IsUUID()
  posSaleId?: string;

  /** A till's credit note. */
  @IsOptional()
  @IsUUID()
  posSaleReturnId?: string;

  /** The bill of a purchase the company documented itself (a Dominican B11, B13 or B17). */
  @IsOptional()
  @IsUUID()
  vendorBillId?: string;
}

/** Some of a contingency's pending documents, in the order they were issued. */
export class ReplacePaperDocumentsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_BATCH)
  limit?: number;

  /** The `next` of the previous batch. */
  @IsOptional()
  @IsListPosition()
  after?: string;
}

export class ReissueReplacementDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  reason: string;
}

export class ContingencyDocumentsQueryDto {
  @IsOptional()
  @IsUUID()
  contingencyId?: string;

  @IsOptional()
  @IsIn(REPLACEMENT_STATES)
  state?: ReplacementState;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
