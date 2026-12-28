import { PartialType } from '@nestjs/mapped-types';
import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { SupplierBankAccountType } from '@virtex/shared/types';
import { IsBic, IsCurrencyCode, IsIban } from '../../common/validators/formats';

/** A bank account a supplier is paid into (audit 2026-11-07, CMP-17). */
export class CreateSupplierBankAccountDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  bankName: string;

  @IsString()
  @IsOptional()
  @MaxLength(160, { message: 'validation.constraints.max_length|{"max":160}' })
  accountHolder?: string | null;

  @IsEnum(SupplierBankAccountType)
  @IsOptional()
  accountType?: SupplierBankAccountType;

  /** Digits, letters, spaces or dashes; stored encrypted, shown by its last four. */
  @Matches(/^[0-9A-Za-z][0-9A-Za-z -]{3,39}$/, { message: 'masters.supplier_bank.account_number_invalid' })
  accountNumber: string;

  @IsCurrencyCode()
  @IsOptional()
  currencyCode?: string | null;

  @IsBic()
  @IsOptional()
  swift?: string | null;

  /** Its check digits too: this is where the money goes. */
  @IsIban()
  @IsOptional()
  iban?: string | null;

  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;
}

export class UpdateSupplierBankAccountDto extends PartialType(CreateSupplierBankAccountDto) {}
