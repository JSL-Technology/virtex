import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { PayrollRunType } from '@virtex/shared/types';
import { IsCountryCode, IsIsoDate } from '../../common/validators/formats';

export class CreateRunDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsOptional()
  @IsCountryCode()
  countryCode?: string;

  @IsInt()
  @Min(2000, { message: 'validation.constraints.min|{"min":2000}' })
  @Max(2100, { message: 'validation.constraints.max|{"max":2100}' })
  periodYear: number;

  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(12, { message: 'validation.constraints.max|{"max":12}' })
  periodMonth: number;

  @IsIsoDate()
  @IsOptional()
  payDate?: string;

  @IsEnum(PayrollRunType)
  @IsOptional()
  runType?: PayrollRunType;

  @IsUUID()
  @IsOptional()
  correctsRunId?: string;
}
