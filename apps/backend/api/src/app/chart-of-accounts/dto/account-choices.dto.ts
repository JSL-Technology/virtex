import { IsArray, IsIn, IsOptional, Length } from 'class-validator';
import { ACCOUNT_PURPOSES, type AccountPurpose, type AccountTypeCode } from '@virtex/shared/types';

import { ChoicesQueryDto } from '../../common/dto/choices-query.dto';
import { CommaSeparated } from '../../common/dto/comma-separated';
import { AccountRole, AccountType } from '../enums/account-enums';

export class AccountChoicesQueryDto extends ChoicesQueryDto {
  /** What the account is for; which ones serve is the server's answer. */
  @IsIn(ACCOUNT_PURPOSES, { message: 'validation.constraints.is_in' })
  purpose: AccountPurpose;

  /** Only these types, where the field says so by itself: `EXPENSE,REVENUE`. */
  @IsOptional()
  @CommaSeparated()
  @IsArray({ message: 'validation.constraints.is_array' })
  @IsIn(Object.values(AccountType), { each: true, message: 'validation.constraints.is_in' })
  types?: AccountTypeCode[];

  /** Only the ones that take entries in this currency: one kept in another refuses them. */
  @IsOptional()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  currency?: string;

  /** Only the one the chart marks for this part, for a field that starts filled in with it. */
  @IsOptional()
  @IsIn(Object.values(AccountRole), { message: 'validation.constraints.is_in' })
  role?: AccountRole;
}
