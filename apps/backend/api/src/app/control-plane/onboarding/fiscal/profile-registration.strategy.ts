import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CountryRegistrationStrategy } from './country-registration.strategy';
import { RegisterUserDto } from '../dto/register-user.dto';
import { Organization } from '../../../organizations/entities/organization.entity';
import { User } from '../../../users/entities/user.entity/user.entity';
import { OrganizationsService } from '../../../organizations/organizations.service';
import { fiscalIdentifierLabel, knownMarket, validateTaxId } from '../../../markets';
import { BadRequestError } from '../../../i18n/localized.exception';

/**
 * The registration rules for every supported market, driven by the country profile.
 *
 * There used to be two hand-written strategies — one for the Dominican Republic and one for the
 * United States whose `validate()` had an empty body — and a factory whose `default:` branch
 * returned the empty one. Every market that was not the Dominican Republic therefore registered
 * with no fiscal validation of any kind.
 *
 * One strategy driven by data replaces both. Adding a country is adding a profile and a validator,
 * and it is impossible to add a country that then silently validates nothing: `validateTaxId`
 * returns false for a country it has no algorithm for, and the factory refuses a country with no
 * profile before this is ever reached.
 */
@Injectable()
export class ProfileRegistrationStrategy implements CountryRegistrationStrategy {
  constructor(private readonly organizations: OrganizationsService) {}

  async validate(dto: RegisterUserDto): Promise<void> {
    const market = knownMarket(dto.countryCode);
    if (!market) {
      throw new BadRequestError('auth.country_country_code_not_available_registration', { countryCode: dto.countryCode });
    }

    if (!dto.taxId?.trim()) {
      throw new BadRequestError('auth.label_required_name', { label: fiscalIdentifierLabel(market.code), name: market.profile.name });
    }

    // Re-checked here even though the DTO already validated it. The DTO constraint protects the
    // HTTP boundary; this protects every other caller — the payment-first flow replays a stored
    // payload that was validated hours earlier, and a stored payload is still untrusted input.
    //
    // The taxpayer kind is passed. Without it `validateTaxId` accepts the UNION of both schemes,
    // which made this "defence in depth" strictly weaker than the check it was backing up: a
    // United States nine-digit value passes as an EIN under one prefix rule and as an SSN under
    // another, and only the kind decides which applies.
    if (!validateTaxId(market.code, dto.taxId, dto.taxpayerKind)) {
      throw new BadRequestError('auth.label_not_valid_name', { label: fiscalIdentifierLabel(market.code), name: market.profile.name });
    }

    if (market.profile.address.postalCodeRequired && !dto.postalCode?.trim()) {
      throw new BadRequestError('auth.postal_code_label_required_name', { postalCodeLabel: market.profile.address.postalCodeLabel, name: market.profile.name });
    }
  }

  async provision(
    organization: Organization,
    _user: User,
    manager: EntityManager,
  ): Promise<void> {
    // Taxes, chart of accounts and books, each from its owner, in the signup's transaction (ARQ-01).
    await this.organizations.provisionFiscalPackage(organization, manager);
  }
}
