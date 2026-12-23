import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot } from '@angular/router';
import { settingsModalRedirectGuard } from './settings-modal-redirect.guard';

/**
 * A link to a settings section opens the modal on that section.
 *
 * Every authenticated URL carries the company (`/e/{company}/…`); the guard read the section from
 * the raw URL, found «e», and opened the modal on «that section does not exist» for every link.
 */
describe('settingsModalRedirectGuard', () => {
  let navigate: jest.SpyInstance;

  beforeEach(() => {
    navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  });

  const visit = (url: string) =>
    TestBed.runInInjectionContext(() => settingsModalRedirectGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot));
  const opened = (company: string[], fragment: string, queryParams = {}) => expect(navigate).toHaveBeenCalledWith(company, { fragment, queryParams });

  it('opens the section a company URL names, over that company’s overview', () => {
    expect(visit('/e/nortex/settings/preferences')).toBe(false);
    opened(['/', 'e', 'nortex', 'overview'], 'settings/preferences');
  });

  it('ignores anything after the section, and a fragment that carries nothing', () => {
    visit('/e/nortex/settings/audit-trail/extra#top');
    opened(['/', 'e', 'nortex', 'overview'], 'settings/audit-trail');
  });

  it('opens the first section for a bare settings URL', () => {
    visit('/e/nortex/settings');
    opened(['/', 'e', 'nortex', 'overview'], 'settings/my-profile');
  });

  it('still reads a URL saved before companies were in the path', () => {
    visit('/settings/regional-format');
    opened(['/overview'], 'settings/regional-format');
  });

  /** Dropped here, so nobody could confirm a new e-mail address (auditoría V-34). */
  it('takes the code of an e-mail to the section that reads it', () => {
    visit('/e/nortex/settings/my-profile#email_change_token=a%2Bb');
    opened(['/', 'e', 'nortex', 'overview'], 'settings/my-profile?email_change_token=a%2Bb');
  });

  it('and the payment the provider sent the person back from', () => {
    visit('/e/nortex/settings/billing?session_id=cs_1');
    opened(['/', 'e', 'nortex', 'overview'], 'settings/billing?session_id=cs_1');
  });

  it('but not how an identity check ended: that is for the application, over whatever screen', () => {
    visit('/e/nortex/settings/account-security?step_up=ok&scope=manage_users');
    opened(['/', 'e', 'nortex', 'overview'], 'settings/account-security', { step_up: 'ok', scope: 'manage_users' });
  });
});
