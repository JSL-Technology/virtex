import { LEGAL_DOCUMENTS } from '@virtex/shared/types';
import type { PendingRegistration } from '../entities/pending-registration.entity';
import { recordSignupConsent } from './signup-consent';

/** What a signup stores and refuses is covered with `createPendingRegistration`; here, what reaches the person. */
describe('the consent of a signup, on the person it produced', () => {
  const manager = { create: jest.fn((_entity: unknown, row: unknown) => row), save: jest.fn() };

  beforeEach(() => jest.clearAllMocks());

  it('copies the acceptance onto the person when the account is materialised', async () => {
    const pending = {
      termsVersion: LEGAL_DOCUMENTS.terms.version,
      privacyVersion: LEGAL_DOCUMENTS.privacy.version,
      termsAcceptedAt: new Date('2026-10-12T10:00:00Z'),
      termsAcceptedIp: '203.0.113.7',
      termsAcceptedUserAgent: 'jest',
    } as PendingRegistration;

    await recordSignupConsent(manager as never, pending, 'user-1', 'org-1');

    expect(manager.save.mock.calls[0][1]).toEqual([
      expect.objectContaining({ userId: 'user-1', organizationId: 'org-1', document: 'terms', version: LEGAL_DOCUMENTS.terms.version, ipAddress: '203.0.113.7' }),
      expect.objectContaining({ document: 'privacy', version: LEGAL_DOCUMENTS.privacy.version }),
    ]);
  });

  it('invents no acceptance for a signup that predates consent being recorded', async () => {
    await recordSignupConsent(manager as never, { termsAcceptedAt: null } as PendingRegistration, 'user-1', 'org-1');

    expect(manager.save).not.toHaveBeenCalled();
  });
});
