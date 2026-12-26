import type { EntityManager } from 'typeorm';
import { LegalAcceptance } from './entities/legal-acceptance.entity';
import type { PendingRegistration } from './entities/pending-registration.entity';

/** What a pending signup recorded when its box was ticked. */
export type SignupConsentRecord = Pick<
  PendingRegistration,
  'termsVersion' | 'privacyVersion' | 'termsAcceptedAt' | 'termsAcceptedIp' | 'termsAcceptedUserAgent'
>;

/**
 * Copy the acceptance from the pending signup onto the person it produced.
 *
 * In the materialisation transaction, so an account never exists without the consent it was
 * created under. A pending row from before consent was recorded carries none, and none is
 * invented for it.
 *
 * The transaction acts as the company the signup created (`OrganizationsService.create` stamps it):
 * the row is written for that company, which is what `legal_acceptances_company_records` admits
 * (`LegalAcceptanceRowSecurity1790201000000`), and read back under `legal_acceptances_company_reads`.
 */
export async function recordSignupConsent(
  manager: EntityManager,
  pending: SignupConsentRecord,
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
