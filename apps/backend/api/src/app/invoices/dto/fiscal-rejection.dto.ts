import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * What may be corrected when a document the authority rejected is sent again (audit 2026-12-12,
 * N-02): the buyer it names and the type it is issued as. The amounts are the sale's and are not
 * corrected here: a document whose amounts were wrong is annulled (`AnnulRejectedDto`) and issued
 * again as the sale it was.
 */
export class ReissueRejectedDto {
  /** Why it is reissued, in words: the record of what was corrected. */
  @IsString()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(40, { message: 'validation.constraints.max_length|{"max":40}' })
  customerTaxId?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(1, { message: 'validation.constraints.min_length|{"min":1}' })
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  customerAddress?: string | null;

  /** The market's code for the type to issue it as, where the rejection was about the type. */
  @IsOptional()
  @IsString()
  @MaxLength(8, { message: 'validation.constraints.max_length|{"max":8}' })
  documentType?: string;
}

/** Annul a document the authority rejected: its entries reversed, its goods returned, its number given back if unspent. */
export class AnnulRejectedDto {
  @IsString()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;
}
