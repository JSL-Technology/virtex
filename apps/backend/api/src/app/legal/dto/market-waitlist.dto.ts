import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsCountryCode, IsEmailAddress } from '../../common/validators/formats';

/** "Tell me when you open in my country" (QA A-13). */
export class MarketWaitlistDto {
  @ApiProperty({ example: 'ana@example.com' })
  @IsNotEmpty({ message: 'validation.register_user.email_address_cannot_empty' })
  @IsEmailAddress()
  email: string;

  /** ISO 3166-1 alpha-2 of the market asked for. Any country: these are the ones not served. */
  @ApiProperty({ example: 'ES' })
  @IsCountryCode()
  countryCode: string;

  /** The language the visitor was reading, to write back in it. */
  @ApiProperty({ example: 'es', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(5)
  language?: string;
}
