import { IsEnum, IsObject, IsString, IsOptional, IsUrl, MaxLength } from 'class-validator';
import { Industry } from '@virtex/shared/types';

import { IsCountryCode } from '../../common/validators/formats';
import { AsIndustry } from '../../common/transformers/industry.transformer';

export class UpdateOrganizationDto {
  @IsOptional()
  @IsString()
  legalName?: string;

  @IsOptional()
  @IsString()
  taxId?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  city?: string;

  /**
   * First-level division and postal code. Collected at signup and stored on the organization, but
   * the profile could neither show nor edit them, so a tenant who moved had no way to correct the
   * fiscal address their documents carry (QA A-02).
   */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string;

  @IsOptional()
  @IsCountryCode()
  country?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsUrl()
  website?: string;

  @IsOptional()
  @AsIndustry()
  @IsEnum(Industry)
  industry?: Industry;

  /**
   * The registration data the company's tax authority requires (`MarketIdentity.fiscalFields`):
   * the Dominican income type, the Mexican fiscal regime. Collected at signup and, until now, never
   * editable, so a company whose answer changed — or that signed up before a field was asked — had
   * no way to give it, and every document that declares it could not be issued (audit 2026-12-13,
   * F-06). Replaced whole and checked against the market's schema in the service: a required field
   * left out, a code the authority does not publish and a key the market does not ask for are all
   * refused. Documents already issued keep what they declared.
   */
  @IsOptional()
  @IsObject()
  fiscalProfile?: Record<string, unknown>;
}
