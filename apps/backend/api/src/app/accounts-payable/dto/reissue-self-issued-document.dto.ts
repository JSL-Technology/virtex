import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Send again a document the company issued for a purchase and its authority rejected or never
 * received (QA-01). What is corrected is the supplier's record, which the document is built from
 * again; this says what was corrected, for whoever reads its history.
 */
export class ReissueSelfIssuedDocumentDto {
  @IsString()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;
}
