import { EntityManager } from 'typeorm';
import { LEGAL_DOCUMENTS } from '@virtex/shared/types';
import { BadRequestError } from '../../i18n/localized.exception';
import type { RegisterCheckoutDto } from '../dto/register-checkout.dto';
import { LegalAcceptance } from '../entities/legal-acceptance.entity';
import type { PendingRegistration } from '../entities/pending-registration.entity';

/**
 * The acceptance of the Terms and the Privacy policy as the signup gave it (QA C-07).
 *
 * `ipAddress` and `userAgent` come from the request, never from the body: they are evidence of
 * where the acceptance was given, and evidence the applicant could write would prove nothing.
 */
export interface SignupConsent {
  termsVersion: string;
  privacyVersion: string;
  acceptedAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
}

/**
 * Refuse a signup that did not accept the documents in force.
 *
 * The same rule the DTO states, restated where the pending row is written: the DTO protects the
 * HTTP route, this protects the service.
 */
export function assertSignupConsent(dto: Partial<RegisterCheckoutDto>, consent: SignupConsent): void {
  if (dto.acceptTerms !== true) {
    throw new BadRequestError('validation.register_checkout.terms_must_be_accepted');
  }
  if (
    consent.termsVersion !== LEGAL_DOCUMENTS.terms.version ||
    consent.privacyVersion !== LEGAL_DOCUMENTS.privacy.version
  ) {
    throw new BadRequestError('validation.register_checkout.legal_version_outdated');
  }
}

/**
 * Copy the acceptance from the pending signup onto the person it produced.
 *
 * In the materialisation transaction, so an account never exists without the consent it was
 * created under. A pending row from before consent was recorded carries none, and none is
 * invented for it.
 */
export async function recordSignupConsent(
  manager: EntityManager,
  pending: PendingRegistration,
  userId: string,
  organizationId: string,
): Promise<void> {
  if (!pending.termsAcceptedAt) return;
  const rows = (
    [
      ['terms', pending.termsVersion],
      ['privacy', pending.privacyVersion],
    ] as const
  )
    .filter(([, version]) => !!version)
    .map(([document, version]) =>
      manager.create(LegalAcceptance, {
        userId,
        organizationId,
        document,
        version: version as string,
        acceptedAt: pending.termsAcceptedAt as Date,
        ipAddress: pending.termsAcceptedIp,
        userAgent: pending.termsAcceptedUserAgent,
        source: 'signup',
      }),
    );
  if (rows.length) await manager.save(LegalAcceptance, rows);
}
