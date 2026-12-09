import { inject } from '@angular/core';
import { CanActivateFn, Router, RouterStateSnapshot } from '@angular/router';
import { ORGANIZATION_SEGMENT, pathWithoutOrganization, slugFromUrl } from '../tenancy/organization-url';

/**
 * Intercepts direct navigation to /settings/* and re-routes it to the overview with a hash
 * fragment, so the settings modal opens as an overlay on the section the URL names.
 *
 * Every authenticated URL carries the company — `/e/{company}/settings/preferences` — so the
 * section is read from the path without that prefix. Read from the raw URL, it was «e», and every
 * link to a settings section opened the modal on «that section does not exist».
 */
export const settingsModalRedirectGuard: CanActivateFn = (_route, state: RouterStateSnapshot) => {
  const router = inject(Router);

  // `/settings/my-profile` → `my-profile`; a bare `/settings` opens the first section.
  const path = pathWithoutOrganization(state.url).split('?')[0];
  const section = path.replace(/^\/settings\/?/, '').split('/').filter(Boolean)[0] || 'my-profile';

  // The overview of the same company the link names, not whichever one a redirect would pick.
  const slug = slugFromUrl(state.url);
  const overview = slug ? ['/', ORGANIZATION_SEGMENT, slug, 'overview'] : ['/overview'];
  router.navigate(overview, { fragment: `settings/${section}` });
  return false;
};
