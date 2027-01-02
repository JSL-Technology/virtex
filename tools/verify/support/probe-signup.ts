import type { INestApplicationContext } from '@nestjs/common';
import {
  OpenedRegistration,
  PendingApplicant,
  PendingRegistrationStore,
} from '../../../apps/backend/api/src/app/control-plane/onboarding/persistence/pending-registration-store';

/** What a probe signup gives; whatever a signup may leave out, it leaves out. */
export type ProbeApplicant = Pick<PendingApplicant, 'email' | 'firstName' | 'lastName' | 'passwordHash' | 'organizationName' | 'planSlug'> &
  Partial<PendingApplicant>;

const LEFT_OUT: Omit<PendingApplicant, keyof Pick<PendingApplicant, 'email' | 'firstName' | 'lastName' | 'passwordHash' | 'organizationName' | 'planSlug'>> = {
  phone: null,
  phoneVerified: false,
  taxId: null,
  taxpayerKind: null,
  fiscalProfile: null,
  industry: null,
  companySize: null,
  address: null,
  addressNumber: null,
  addressComplement: null,
  addressDistrict: null,
  city: null,
  localityCode: null,
  state: null,
  postalCode: null,
  // A signup names its market (`PendingRegistrationNamesItsMarket1790203710000`).
  countryCode: 'DO',
  termsVersion: null,
  privacyVersion: null,
  termsAcceptedAt: null,
  termsAcceptedIp: null,
  termsAcceptedUserAgent: null,
};

/**
 * Opens a paid signup the way the product does, through `PendingRegistrationStore`: a probe has no
 * other way into `pending_registrations` (`PendingRegistrationRowSecurity1790202100000`). It awaits
 * its payment for an hour.
 */
export function openProbeSignup(app: INestApplicationContext, applicant: ProbeApplicant): Promise<OpenedRegistration> {
  return app.get(PendingRegistrationStore).open({ ...LEFT_OUT, ...applicant }, 3_600_000);
}
