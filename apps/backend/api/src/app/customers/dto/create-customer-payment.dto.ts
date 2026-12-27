import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { RECEIPT_SETTLEMENT_KINDS, type ReceiptSettlementKind } from '@virtex/shared/types';

export class CustomerPaymentLineDto {
  @IsUUID()
  @IsNotEmpty()
  invoiceId: string;

  /** Cash applied to this invoice, in the receipt's currency. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  amount: number;

  /**
   * Consumption tax the customer withheld and paid to the authority on our behalf.
   *
   * It settles the receivable without cash arriving, and is recoverable against our own return.
   * There was no field for it, so a receipt net of withholding under-relieved the invoice and left
   * the balance permanently short by the withheld amount.
   */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  taxWithheld?: number;

  /** Income tax the customer withheld on this collection. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  incomeTaxWithheld?: number;

  /** Settlement discount granted on this invoice. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  discount?: number;
}

export class CreateCustomerPaymentDto {
  /** The branch that collected it. Omitted: the person's default branch, else the headquarters. */
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsUUID()
  @IsNotEmpty()
  customerId: string;

  @IsDateString({ strict: true })
  @IsNotEmpty()
  paymentDate: string;

  /** The bank or cash account the funds arrive in. */
  @IsUUID()
  @IsNotEmpty()
  bankAccountId: string;

  /**
   * Everything received, in `currencyCode`.
   *
   * Held separately from the sum of the lines so an advance or an overpayment can be recorded: the
   * difference is carried as unapplied cash. Previously the receipt had to match existing invoices
   * exactly, so a customer paying ahead had nowhere to be recorded.
   */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  amountReceived: number;

  /**
   * Drawn from advances this customer already paid, in `currencyCode`.
   *
   * A receipt may be funded by fresh cash, by money already held, or by both. Zero cash and a
   * non-zero draw is the ordinary case of "apply the deposit to this invoice", which is why
   * `amountReceived` no longer has to be positive — but the two together still must be.
   */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  advanceApplied?: number;

  @IsString()
  @IsOptional()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  currencyCode?: string;

  /** How the money came in. A sale on credit, a gift card or a barter brings none, so none is a receipt. */
  @IsIn(RECEIPT_SETTLEMENT_KINDS, { message: 'validation.constraints.is_in' })
  @IsOptional()
  paymentMethod?: ReceiptSettlementKind;

  /** One of the company's payment methods (`ZELLE`), by code. Present, it decides the kind — see `statedPayment`. */
  @IsString()
  @IsOptional()
  @MaxLength(20, { message: 'validation.constraints.max_length|{"max":20}' })
  paymentMethodCode?: string;

  @IsString()
  @IsOptional()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  reference?: string;

  /** Which invoices this settles. May be empty for a pure advance. */
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomerPaymentLineDto)
  @IsOptional()
  lines?: CustomerPaymentLineDto[];
}

export class VoidCustomerPaymentDto {
  /** Why: a bounced cheque, a returned transfer, a receipt raised in error. */
  @IsString()
  @IsNotEmpty()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;

  /** When the reversal is booked. Defaults to today. */
  @IsDateString({ strict: true })
  @IsOptional()
  reversalDate?: string;
}
