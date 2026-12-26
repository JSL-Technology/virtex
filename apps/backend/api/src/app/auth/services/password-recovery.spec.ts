import { createHash } from 'node:crypto';
import { PasswordRecoveryService } from './password-recovery.service';

/**
 * Requesting a reset link.
 *
 * The audit of 2026-10-31 (AUTH-01) found every request for an EXISTING account answered 500
 * (`ms is not a function`: a namespace import of a CommonJS function under `esModuleInterop`),
 * while an unknown address got 200. Recovery was unusable, and the difference in status codes told
 * anyone which addresses had accounts. These tests pin both halves: the token is actually issued,
 * and the answer is identical whatever happens.
 *
 * The link is written by `user_password_reset_issue` (`CredentialStore.issuePasswordReset`), whose
 * expiry and bounds are the database's and are checked against PostgreSQL in
 * `user-security-row-security.integration.spec.ts`. Here: what is e-mailed is what is stored.
 */
describe('PasswordRecoveryService.sendPasswordResetLink', () => {
  function build(overrides: { user?: unknown; sendMail?: jest.Mock } = {}) {
    const save = jest.fn().mockImplementation(async (entity: unknown) => entity);
    const manager = { save, getRepository: jest.fn() };
    const userRepository = {
      findOne: jest.fn().mockResolvedValue(overrides.user ?? null),
      manager,
    };
    const mailService = {
      sendPasswordResetEmail: overrides.sendMail ?? jest.fn().mockResolvedValue(undefined),
    };
    const credentials = { issuePasswordReset: jest.fn().mockResolvedValue(true) };
    const service = new PasswordRecoveryService(
      userRepository as never,
      mailService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      credentials as never,
    );
    // The simulated delay protects timing parity in production; it only slows the suite here.
    (service as unknown as { simulateDelay: () => Promise<void> }).simulateDelay = async () => undefined;
    return { service, userRepository, mailService, credentials };
  }

  it('issues a token with a real expiry for an existing account, and stores the hash of the one it mails', async () => {
    const user = { id: 'u-1', email: 'ana@example.com' };
    const { service, mailService, credentials } = build({ user });

    const result = await service.sendPasswordResetLink({ email: 'Ana@Example.com ' } as never);

    expect(result.message).toContain('Si existe una cuenta');
    expect(mailService.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    expect(credentials.issuePasswordReset).toHaveBeenCalledTimes(1);
    const [person, storedHash, ttlSeconds] = credentials.issuePasswordReset.mock.calls[0];
    const [, mailedToken, expiresIn] = mailService.sendPasswordResetEmail.mock.calls[0];
    expect(person).toBe('u-1');
    expect(storedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(storedHash).toBe(createHash('sha256').update(mailedToken).digest('hex'));
    // The link's lifetime, as the e-mail states it (`JWT_RESET_PASSWORD_EXPIRATION`, 15m by default).
    expect(expiresIn).toBe('15m');
    expect(ttlSeconds).toBe(15 * 60);
  });

  it('mails nothing when no credentials row could be written', async () => {
    const { service, mailService, credentials } = build({ user: { id: 'u-3', email: 'z@example.com' } });
    credentials.issuePasswordReset.mockResolvedValue(false);
    const result = await service.sendPasswordResetLink({ email: 'z@example.com' } as never);
    expect(mailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(result.message).toContain('Si existe una cuenta');
  });

  it('looks the address up normalised', async () => {
    const { service, userRepository } = build();
    await service.sendPasswordResetLink({ email: '  Ana@Example.COM ' } as never);
    expect(userRepository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: 'ana@example.com' } }),
    );
  });

  it('answers an existing and an unknown address identically, even when issuing fails', async () => {
    const failing = jest.fn().mockRejectedValue(new Error('smtp down'));
    const existing = build({ user: { id: 'u-2', email: 'x@example.com', security: null }, sendMail: failing });
    const unknown = build();

    const a = await existing.service.sendPasswordResetLink({ email: 'x@example.com' } as never);
    const b = await unknown.service.sendPasswordResetLink({ email: 'nobody@example.com' } as never);

    expect(a).toEqual(b);
  });
});
