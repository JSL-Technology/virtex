import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { IsIsoDate } from '../../common/validators/formats';

export class CreateTimesheetDto {
  @IsUUID()
  @IsNotEmpty()
  projectId: string;

  @IsUUID()
  @IsOptional()
  taskId?: string;

  @IsIsoDate()
  @IsNotEmpty()
  date: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  hours: number;

  @IsString()
  @IsOptional()
  description?: string;
}
