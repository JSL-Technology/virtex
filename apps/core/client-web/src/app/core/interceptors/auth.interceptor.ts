import {
  HttpInterceptorFn,
  HttpRequest,
  HttpHandlerFn,
  HttpEvent,
  HttpErrorResponse,
} from '@angular/common/http';
import { inject, Injector } from '@angular/core';
import { Observable, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { asDestination, CSRF_HEADER } from '@virtex/shared/types';
import type { DestinationType } from '@virtex/shared/types';
import { Destinations } from '../navigation/destinations.service';
import { AuthService } from '../services/auth';
import { NotificationService } from '../services/notification';
import { AuthQueueService } from '../services/auth-queue.service';
import { IS_PUBLIC_API } from '../tokens/http-context.tokens';
import { AuthStatus } from '../../shared/enums/auth-status.enum';
import { readCsrfCookie } from '../auth/csrf-token';
import { stepUpScopeOf } from '../services/step-up.service';

/**
 * Refusals of the whole session, and the settings section where each one is solved. The company
 * stopped paying, or the person owes the second factor their company requires.
 *
 * The second one sent to «Security», which is the COMPANY's policy and only administrators open: a
 * member held until they activated their second factor read «this section is not for you», with no
 * way to the one place that let them in (auditoría V-34).
 */
const SOLVED_IN: Readonly<Record<string, DestinationType>> = {
  'saas.subscription_suspended': 'settings_billing',
  'saas.subscription_required': 'settings_billing',
  'auth.mfa_required_by_organization': 'settings_account_security',
};

/** Takes the person there, and says why, once: a screen fires a dozen reads and they fail together. */
function takeToSolution(injector: Injector, type: DestinationType, error: HttpErrorResponse): void {
  const destinations = injector.get(Destinations);
  const destination = asDestination(type);
  if (!destination || destinations.isOpen(destination)) return;
  void destinations.open(destination);
  injector.get(NotificationService).showHttpError(error, 'errors.forbidden');
}

export const authInterceptor: HttpInterceptorFn = (
  req: HttpRequest<unknown>,
  next: HttpHandlerFn,
): Observable<HttpEvent<unknown>> => {
  const injector = inject(Injector);
  // Inject AuthQueueService (Singleton) to manage state across requests
  const authQueueService = inject(AuthQueueService);

  let authReq = req.clone({
    withCredentials: true,
  });

  // Read the CSRF cookie ourselves rather than through HttpXsrfTokenExtractor.
  //
  // The extractor only knows the name it was configured with, and the server now issues the
  // cookie as `__Host-XSRF-TOKEN` in every deployment — the prefix is what stops a compromised
  // sibling subdomain from overwriting it. Angular's default extractor looks for the unprefixed
  // name, finds nothing, sends no header, and every state-changing request comes back 403.
  const xsrfToken = readCsrfCookie();
  if (xsrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    authReq = authReq.clone({
      headers: authReq.headers.set(CSRF_HEADER, xsrfToken),
    });
  }

  return next(authReq).pipe(
    catchError((error: HttpErrorResponse) => {
      const isUnauthorized = error.status === 401;

      // Verificamos si la ruta es pública usando el HttpContextToken
      const isPublicAuthApiRoute = req.context.get(IS_PUBLIC_API);

      /**
       * The company's subscription is not in good standing, or the session is held until this person
       * enrols the second factor their company requires. Both are enforced on every authenticated
       * route, so every data call answers 403 at once: a wall of failed requests, and the one action
       * that resolves it is the one the person has not been told to take.
       *
       * Neither is a 401 and neither may trigger a refresh: the session is real, and the hold travels
       * IN the token. Read from `messageKey`, the field the API sends.
       */
      const solution = error.status === 403 ? SOLVED_IN[String(error.error?.messageKey ?? '')] : undefined;
      if (solution) {
        takeToSolution(injector, solution, error);
        return throwError(() => error);
      }

      // A 401 is only worth answering with a refresh when we believe there is a session to renew.
      // Without this check, any authenticated call made while signed out — a stray component that
      // outlived a logout, a deep link that starts loading before the redirect lands — answers the
      // 401 with a refresh that can only fail, and that failure then triggers a logout of a user
      // who is already logged out. The session state is authoritative here because
      // `resolveSession()` establishes it before the first route is ever evaluated.
      //
      // Resolved lazily, and only once we already know we are on the 401 path, so the interceptor
      // still cannot create the AuthService -> HttpClient -> interceptor construction cycle.
      // A step-up challenge is a 401 about the ACTION, not about the session: the session is fine
      // and refreshing it cannot help. `stepUpInterceptor` answers those; this must not treat
      // one as an expired session, refresh, retry, fail again and sign the user out.
      //
      // Likewise a 401 that answers a CREDENTIAL CHECK — a wrong password in the step-up dialog,
      // a wrong current password, a wrong 2FA code, a failed sign-in — says nothing about the
      // session. Treating one as expiry refreshed, REPLAYED the failed attempt (so each typo cost
      // two attempts of a five-attempt budget) and then signed the user out with the dialog still
      // open (QA A-01); on the sign-in page it showed "your session expired" for a mistyped
      // password (QA M-12).
      const needsRefresh =
        isUnauthorized &&
        stepUpScopeOf(error) === null &&
        !isCredentialCheck(req, error) &&
        !isPublicAuthApiRoute &&
        injector.get(AuthService).authStatus() === AuthStatus.authenticated;

      if (needsRefresh) {
        if (!authQueueService.isRefreshingToken) {
          authQueueService.startRefresh();

          // Lazy injection to avoid circular dependency
          const authService = injector.get(AuthService);

          return authService.refreshAccessToken().pipe(
            switchMap((response) => {
              authQueueService.finishRefreshSuccess(); // Emitir valor para liberar la cola

              // Al reintentar la petición, nos aseguramos de usar el token XSRF más reciente
              // por si cambió durante el refresco o la redirección
              const newToken = readCsrfCookie();
              let retryReq = authReq;
              if (
                newToken &&
                !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
              ) {
                retryReq = authReq.clone({
                  headers: authReq.headers.set(CSRF_HEADER, newToken),
                });
              }

              return next(retryReq);
            }),
            catchError((refreshError) => {
              authQueueService.finishRefreshError(); // Emitir false para indicar fallo

              if (refreshError.status === 0) {
                return throwError(() => refreshError);
              }

              // Lazy injection for logout
              const authService = injector.get(AuthService);
              //  The refresh was refused, so the session is gone. Say so on the sign-in page:
              //  landing back there with no message reads as "I clicked something wrong".
              //  Only for someone who HAD a session: a visitor on a public page (signing up,
              //  resetting a password) has nothing to expire, and sending them to the sign-in page
              //  threw away whatever form they were filling in.
              if (authService.isAuthenticated()) {
                authService.logout(false, 'expired');
              }
              return throwError(() => refreshError);
            }),
          );
        } else {
          return authQueueService.waitForTokenRefresh().pipe(
            switchMap((tokenSuccess) => {
              if (tokenSuccess === false) {
                return throwError(() => new Error('Token refresh failed'));
              }

              // Igual que arriba, actualizamos el token XSRF antes de reintentar
              const newToken = readCsrfCookie();
              let retryReq = authReq;
              if (
                newToken &&
                !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
              ) {
                retryReq = authReq.clone({
                  headers: authReq.headers.set(CSRF_HEADER, newToken),
                });
              }

              return next(retryReq);
            }),
          );
        }
      }

      return throwError(() => error);
    }),
  );
};

/**
 * Endpoints that VERIFY a credential. A 401 from one of them is the answer to the check, never a
 * statement about the session, and must not be answered with a refresh-and-replay.
 */
const CREDENTIAL_CHECK_PATHS = [
  '/auth/login',
  '/auth/step-up',
  '/auth/refresh',
  '/auth/change-password',
  '/auth/set-password',
  '/auth/reset-password',
];

/** Error codes that report a failed credential, whichever endpoint returned them. */
const CREDENTIAL_FAILURE_CODES = new Set([
  'AUTH_INVALID_CREDENTIALS',
  'AUTH_TWO_FACTOR_INVALID',
  'AUTH_TWO_FACTOR_REQUIRED',
  'AUTH_VERIFICATION_CODE_INVALID',
  'AUTH_VERIFICATION_CODE_EXPIRED',
  'AUTH_VERIFICATION_CODE_NOT_FOUND',
  'AUTH_ACCOUNT_LOCKED',
  'STEP_UP_INVALID_CREDENTIALS',
]);

export function isCredentialCheck(
  req: { url: string },
  error: { error?: unknown },
): boolean {
  let path = req.url;
  try {
    path = new URL(req.url, 'http://local').pathname;
  } catch {
    /* relative URL without a base: use as is */
  }
  if (CREDENTIAL_CHECK_PATHS.some((p) => path.includes(p))) return true;
  const body = (error?.error ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof body.code === 'string' ? body.code : typeof body.message === 'string' ? body.message : '';
  return CREDENTIAL_FAILURE_CODES.has(code);
}

