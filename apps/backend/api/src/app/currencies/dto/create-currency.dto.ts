import { IsNotEmpty, IsString } from 'class-validator';
import { IsCurrencyCode } from '../../common/validators/formats';

export class CreateCurrencyDto {
  @IsNotEmpty()
  @IsString()
  name: string;

  @IsCurrencyCode()
  code: string;

  @IsNotEmpty()
  @IsString()
  symbol: string;
}