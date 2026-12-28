
import { IsString, IsNotEmpty, IsOptional } from 'class-validator';
import { IsEmailAddress } from '../../common/validators/formats';

export class CreateLeadDto {
  @IsString()
  @IsNotEmpty()
  topic: string;

  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @IsString()
  @IsOptional()
  companyName?: string;

  @IsEmailAddress()
  email: string;

  @IsString()
  @IsOptional()
  phone?: string;
}