import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { PaymentBatchStatus } from '@virtex/shared/types';
import { IsIsoDate } from '../../common/validators/formats';

export class VendorPaymentQueryDto {
  @IsUUID()
  @IsOptional()
  supplierId?: string;

  @IsUUID()
  @IsOptional()
  bankAccountId?: string;

  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsIn(Object.values(PaymentBatchStatus))
  @IsOptional()
  status?: PaymentBatchStatus;

  @IsIsoDate()
  @IsOptional()
  from?: string;

  @IsIsoDate()
  @IsOptional()
  to?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  @IsOptional()
  limit?: number;
}
