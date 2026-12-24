import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs/operators';
import { ACCESS_DATA, AccessRequirement, accessDenial } from '../modules/route-access';
import { AuthService } from '../services/auth';

/** Where a refused navigation is sent. Declared at the top level, outside the guarded shell. */
const DENIED_ROUTE = '/unauthorized';

/** The router's half of the access rule: an address does not open what the menu does not offer (IA-02). */
export const permissionsGuard: CanActivateFn = (route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  const access = route.data[ACCESS_DATA] as AccessRequirement | undefined;
  if (!access) return true;

  // Permissions live on the principal, so the session has to be resolved before they can be
  // judged — evaluating early reports "no permissions" for a user who simply has not loaded yet
  // and redirects them to /unauthorized (OWASP ASVS V4; CWE-362 client-state race).
  // `resolveSession()` is memoised, so this is a replayed value rather than a request.
  return authService.resolveSession().pipe(
    map(() => {
      const denial = accessDenial(authService, access);
      if (!denial) return true;

      // Never redirect to the page we are already on.
      //
      // A guard that answers a refusal with a UrlTree the router then refuses again is an
      // unbounded navigation loop — Angular caps `redirectTo` in the route config, but not a
      // UrlTree returned from a guard — and it freezes the tab rather than failing. The denied
      // route is guardless and outside the shell precisely so this cannot happen; this check is
      // the second lock on the same door, so a future misconfiguration degrades to a blocked
      // navigation instead of a hung browser.
      if (state.url.split('?')[0] === DENIED_ROUTE) return false;

      // A missing permission says nothing about the company; the product and the plan are named,
      // because each has its own remedy.
      const reason = denial === 'product' ? { module: access.module } : denial === 'plan' ? { feature: access.feature } : {};
      return router.createUrlTree([DENIED_ROUTE], { queryParams: { url: state.url, ...reason } });
    }),
  );
};
