import { IsOptional, IsString, MaxLength } from 'class-validator';
import { BlankToUndefined } from '../../common/transformers/blank-to-undefined.transformer';
import { IsEmailAddress } from '../../common/validators/formats';

/** Where to send an invoice, and an optional note for the body. */
export class SendInvoiceDto {
  /** Defaults to the customer's e-mail on file. */
  @BlankToUndefined()
  @IsEmailAddress()
  @IsOptional()
  to?: string;

  @BlankToUndefined()
  @IsString()
  @IsOptional()
  @MaxLength(1000, { message: 'validation.constraints.max_length|{"max":1000}' })
  message?: string;
}
