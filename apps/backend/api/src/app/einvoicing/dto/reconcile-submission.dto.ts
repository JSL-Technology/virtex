import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * A person's decision on a document whose fate at the authority is unknown (audit 2026-12-13,
 * H-02): the reason is mandatory — it is the evidence the decision rests on — and, to record the
 * authority's handle, the handle itself, as the authority issues it.
 */
export class ReconcileSubmissionDto {
  @ApiProperty({ description: 'En qué se basa la decisión (p. ej. qué se vio en el portal de la autoridad).', minLength: 10, maxLength: 1000 })
  @IsString()
  @MinLength(10, { message: 'einvoicing.submission_reason_required' })
  @MaxLength(1000)
  reason: string;

  /** Its format is the regime's to check (`FiscalRegimeAdapter.isAuthorityHandle`). */
  @ApiPropertyOptional({ description: 'El identificador que la autoridad dio al envío del documento.', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  trackingId?: string;
}
