import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { VendorDebitNoteStatus } from '@virtex/shared/types';
import { IsIsoDate } from '../../common/validators/formats';

export class VendorDebitNoteQueryDto {
  @IsUUID()
  @IsOptional()
  supplierId?: string;

  @IsUUID()
  @IsOptional()
  vendorBillId?: string;

  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsIn(Object.values(VendorDebitNoteStatus))
  @IsOptional()
  status?: VendorDebitNoteStatus;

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
