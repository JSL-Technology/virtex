import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** Send a till document the authority rejected again, corrected (audit 2026-12-12, N-02). */
export class ReissueRejectedPosDto {
  @IsString()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  reason: string;

  /** The buyer's identifier, where the rejection was about it (a sale's only). */
  @IsOptional()
  @IsString()
  @MaxLength(40, { message: 'validation.constraints.max_length|{"max":40}' })
  customerTaxId?: string | null;

  /** Which of the market's documents it is, where the number alone does not say (L-8b). */
  @IsOptional()
  @IsString()
  @MaxLength(32, { message: 'validation.constraints.max_length|{"max":32}' })
  customerTaxIdType?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  customerName?: string | null;
}
