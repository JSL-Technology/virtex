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
  let navigate: jest.Mock;

  beforeEach(() => {
    navigate = jest.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({ providers: [{ provide: Router, useValue: { navigate } }] });
  });

  const visit = (url: string) =>
    TestBed.runInInjectionContext(() => settingsModalRedirectGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot));

  it('opens the section a company URL names, over that company’s overview', () => {
    expect(visit('/e/nortex/settings/preferences')).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/', 'e', 'nortex', 'overview'], { fragment: 'settings/preferences' });
  });

  it('ignores the query, the fragment and anything after the section', () => {
    visit('/e/nortex/settings/audit-trail/extra?from=2026-01-01#top');
    expect(navigate).toHaveBeenCalledWith(['/', 'e', 'nortex', 'overview'], { fragment: 'settings/audit-trail' });
  });

  it('opens the first section for a bare settings URL', () => {
    visit('/e/nortex/settings');
    expect(navigate).toHaveBeenCalledWith(['/', 'e', 'nortex', 'overview'], { fragment: 'settings/my-profile' });
  });

  it('still reads a URL saved before companies were in the path', () => {
    visit('/settings/regional-format');
    expect(navigate).toHaveBeenCalledWith(['/overview'], { fragment: 'settings/regional-format' });
  });
});
