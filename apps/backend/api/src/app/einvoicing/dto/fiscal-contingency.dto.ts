import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDate, IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';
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

/** The pre-printed document to replace: an invoice, or a till sale. */
export class ReplacePaperDocumentDto {
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @IsOptional()
  @IsUUID()
  posSaleId?: string;
}

export class PendingReplacementsQueryDto {
  @IsOptional()
  @IsUUID()
  contingencyId?: string;
}
