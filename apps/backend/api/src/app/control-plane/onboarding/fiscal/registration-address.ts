import type { AddressInput } from '../../../markets';

/** The address lines of a signup, as the form sends them. */
export interface RegistrationAddressLines {
  address?: string | null;
  addressNumber?: string | null;
  addressComplement?: string | null;
  addressDistrict?: string | null;
  city?: string | null;
  localityCode?: string | null;
  state?: string | null;
  postalCode?: string | null;
}

/** A signup's address as the one address rule reads it (`storedAddress`). */
export function registrationAddressOf(
  dto: RegistrationAddressLines,
): AddressInput {
  return {
    address: dto.address,
    number: dto.addressNumber,
    complement: dto.addressComplement,
    district: dto.addressDistrict,
    city: dto.city,
    localityCode: dto.localityCode,
    state: dto.state,
    postalCode: dto.postalCode,
  };
}
