import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { MAX_PAYMENT_TERM_DAYS } from '@virtex/shared/types';
import { CreateCustomerDto } from './create-customer.dto';

/**
 * A customer as an import file states it (ARQ-11). A sheet names the payment term by its CODE
 * (`NET30`), which a person can read and type, never by the id the API stores; and an older sheet
 * that still carries a number of credit days is understood through the company's
 * single-installment term of those days. Both are resolved to `paymentTermId` before the row
 * reaches `CustomersService`, and a row whose term cannot be resolved is refused, not imported with
 * the company default in its place.
 */
export class ImportCustomerDto extends CreateCustomerDto {
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/, { message: 'payment_terms.code_format' })
  @IsOptional()
  paymentTermCode?: string;

  // A cell of an imported file is text: only whole digits are a number of days. Anything else stays
  // as written and is refused, never coerced (an empty cell would otherwise read as 0, due on receipt).
  @Transform(({ value }) => (typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value))
  @IsInt()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(MAX_PAYMENT_TERM_DAYS, { message: `validation.constraints.max|{"max":${MAX_PAYMENT_TERM_DAYS}}` })
  @IsOptional()
  creditDays?: number | null;
}
