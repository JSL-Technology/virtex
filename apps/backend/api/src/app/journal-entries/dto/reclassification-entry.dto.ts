
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

export class CreateReclassificationEntryDto {
  @IsUUID()
  @IsNotEmpty({
    message: 'validation.reclassification_entry.ledger_id_ledger_id_required',
  })
  ledgerId: string;

  @IsDateString({ strict: true })
  @IsNotEmpty()
  date: string;

  @IsString()
  @IsNotEmpty()
  description: string;

  @IsUUID()
  @IsNotEmpty()
  fromAccountId: string;

  @IsUUID()
  @IsNotEmpty()
  toAccountId: string;

  @IsNumber()
  @Min(0.01)
  amount: number;

  @IsUUID()
  @IsNotEmpty()
  journalId: string;

  /** Whom the amount is with, when one of the accounts is a receivable or a payable. */
  @IsUUID()
  @IsOptional()
  customerId?: string;

  @IsUUID()
  @IsOptional()
  supplierId?: string;
}
