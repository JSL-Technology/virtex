import { Expose, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrganizationResponseDto } from '../../auth/dto/user-response.dto';
import { TaxpayerKind, type TaxpayerKindValue } from '../../markets';

/**
 * The company profile, as Settings › Company profile edits it (QA A-02).
 *
 * `GET /organizations/profile` used to serialise through `OrganizationResponseDto`, which is the
 * company HEADER every screen draws — name, tax id, logo, currency — and deliberately nothing
 * more. The profile form read the address, city, state, postal code and industry off that and
 * found nothing, so a tenant who had typed all of it at signup opened the profile to empty fields
 * and concluded the signup had lost it. It had not: the columns were filled, the response simply
 * did not carry them.
 *
 * A dedicated DTO rather than widening the header: the header travels on every session refresh,
 * and the address of the company is not something every screen needs.
 */
export class OrganizationProfileResponseDto extends OrganizationResponseDto {
  @ApiPropertyOptional() @Expose() address: string | null;
  /** The parts of the street line its market states apart (`storedAddress`). */
  @ApiPropertyOptional() @Expose() addressNumber: string | null;
  @ApiPropertyOptional() @Expose() addressComplement: string | null;
  @ApiPropertyOptional() @Expose() addressDistrict: string | null;
  @ApiPropertyOptional() @Expose() city: string | null;
  /** The authority's code of the locality, where the market codes them (Brazil's IBGE `cMun`). */
  @ApiPropertyOptional() @Expose() localityCode: string | null;
  /** First-level division: a coded value (`TX`, `CMX`, `32`) where the country publishes one. */
  @ApiPropertyOptional() @Expose() state: string | null;
  @ApiPropertyOptional() @Expose() postalCode: string | null;
  @ApiPropertyOptional() @Expose() industry: string | null;
  @ApiPropertyOptional() @Expose() companySize: string | null;
  @ApiPropertyOptional() @Expose() phone: string | null;
  @ApiPropertyOptional() @Expose() website: string | null;
  @ApiPropertyOptional({ enum: TaxpayerKind, nullable: true }) @Expose() taxpayerKind: TaxpayerKindValue | null;
  /** The company's answers to what its authority requires (`MarketIdentity.fiscalFields`). */
  @ApiPropertyOptional() @Expose() @Transform(({ obj }) => obj.fiscalProfile ?? {}) fiscalProfile: Record<string, string>;

  /**
   * The market the company is registered in, ISO 3166-1 alpha-2 (the header calls it
   * `countryCode`). Fixed since the company was created: its books were provisioned for it, and the
   * profile edit does not take it.
   */
  @ApiProperty()
  @Expose()
  country: string;
}
