import type { ConfigService } from '@nestjs/config';
import { FrontendUrlService } from './frontend-url.service';

/**
 * The links to the signed-in application. That each one opens, and takes what it carries to the
 * screen that reads it, is checked in the client (`destinations.spec.ts`,
 * `settings-modal-redirect.guard.spec.ts`).
 */
describe('FrontendUrlService', () => {
  const links = new FrontendUrlService({ getOrThrow: () => 'https://app.example.test/' } as unknown as ConfigService);

  it('names the screens of the catalogue', () => {
    expect(links.workspaceHome()).toBe('https://app.example.test/overview');
    expect(links.billing()).toBe('https://app.example.test/settings/billing');
    expect(links.confirmEmailChange('a b&c')).toBe('https://app.example.test/settings/my-profile#email_change_token=a%20b%26c');
  });

  it('leaves the placeholder the payment provider fills in as it is', () => {
    expect(links.billingReturn()).toEqual({
      successUrl: 'https://app.example.test/settings/billing?session_id={CHECKOUT_SESSION_ID}',
      cancelUrl: 'https://app.example.test/settings/billing',
      planChangedUrl: 'https://app.example.test/settings/billing?plan_change=confirmed',
    });
  });

  /** Glued after the fragment, the outcome was part of the section's name and nobody read it (V-34). */
  it('says how the identity check ended before the fragment of the page it goes back to', () => {
    expect(links.stepUpComplete('manage_users', '/e/nortex/overview#settings/users')).toBe(
      'https://app.example.test/e/nortex/overview?step_up=ok&scope=manage_users#settings/users',
    );
    expect(links.stepUpFailed('/e/nortex/invoices?status=draft')).toBe('https://app.example.test/e/nortex/invoices?status=draft&step_up=failed');
  });

  it('without a page to go back to, opens the person’s own security, not the company’s', () => {
    expect(links.stepUpFailed()).toBe('https://app.example.test/settings/account-security?step_up=failed');
  });

  it.each(['//evil.test/x', '/\\evil.test', 'https://evil.test', '/@evil.test'])('never leaves the application: %s', (returnTo) => {
    expect(new URL(links.stepUpFailed(returnTo)).origin).toBe('https://app.example.test');
  });
});
