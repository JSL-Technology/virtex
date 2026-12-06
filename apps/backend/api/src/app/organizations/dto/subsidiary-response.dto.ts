import { Expose, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The subsidiary company, as the group's structure shows it: who it is, and nothing about its account. */
export class SubsidiaryCompanyDto {
  @ApiProperty() @Expose() id: string;
  @ApiProperty() @Expose() legalName: string;
  @ApiPropertyOptional() @Expose() taxId: string | null;
  /** ISO 3166-1 alpha-2. */
  @ApiPropertyOptional() @Expose() country: string | null;
}

/**
 * A company the active one controls, and what consolidation records about that control.
 *
 * The routes used to return the `OrganizationSubsidiary` entity with its `subsidiary` relation
 * loaded whole: every column of the other company — its billing customer and subscription ids, its
 * fiscal profile, its contact details, its tenant, the storage key of its logo — to anyone allowed
 * to edit the parent's settings, when the screen shows four of them. Serialised through this, with
 * `excludeExtraneousValues`, a column added to `organizations` tomorrow is not sent until someone
 * decides it should be.
 */
export class SubsidiaryResponseDto {
  @ApiProperty() @Expose() parentOrganizationId: string;
  @ApiProperty() @Expose() subsidiaryOrganizationId: string;
  /** Percentage of the subsidiary the parent owns, 0–100. */
  @ApiProperty() @Expose() ownership: number;
  @ApiPropertyOptional() @Expose() acquisitionDate: string | null;
  @ApiPropertyOptional() @Expose() acquisitionCost: number | null;
  @ApiPropertyOptional() @Expose() investmentAccountId: string | null;
  @ApiPropertyOptional() @Expose() controlEndedOn: string | null;

  /** Present when the route loaded it (the list and an update); a creation answers with the link alone. */
  @ApiPropertyOptional({ type: SubsidiaryCompanyDto })
  @Expose()
  @Type(() => SubsidiaryCompanyDto)
  subsidiary?: SubsidiaryCompanyDto;
}
