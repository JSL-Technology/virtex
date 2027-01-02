import { IsEnum, IsObject, IsString, IsOptional, IsUrl, MaxLength } from 'class-validator';
import { TaxpayerKind } from '../../markets';

export class UpdateOrganizationDto {
  @IsOptional()
  @IsString()
  legalName?: string;

  @IsOptional()
  @IsString()
  taxId?: string;

  /**
   * A juridical or a natural person. Stated with the first identifier when the company had none,
   * and correctable: the identifier is checked again under it, and the fiscal profile judged again
   * (`OrganizationsService.update`).
   */
  @IsOptional()
  @IsEnum(TaxpayerKind, { message: 'validation.taxpayer_kind.state_company_or_individual' })
  taxpayerKind?: TaxpayerKind;

  @IsOptional()
  @IsString()
  address?: string;

  /**
   * The parts of the street line the company's market states apart from it, and its locality by
   * the authority's code: Brazil's `nro`, `xCpl`, `xBairro` and IBGE município (`cMun`). Judged
   * with the rest of the address by the market's model (`storedAddress`): a part the market does
   * not declare, or a locality outside the division, is refused.
   */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  addressNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  addressComplement?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  addressDistrict?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(12)
  localityCode?: string;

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
  @IsString()
  phone?: string;

  @IsOptional()
  @IsUrl()
  website?: string;

  @IsOptional()
  @IsString()
  industry?: string;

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
