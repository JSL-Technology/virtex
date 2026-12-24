import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpHandlerFn, HttpRequest } from '@angular/common/http';
import { firstValueFrom, of, throwError } from 'rxjs';
import { authInterceptor } from './auth.interceptor';
import { Destinations } from '../navigation/destinations.service';
import { AuthService } from '../services/auth';
import { NotificationService } from '../services/notification';
import { AuthQueueService } from '../services/auth-queue.service';
import { HttpXsrfTokenExtractor } from '@angular/common/http';

/**
 * A lapsed subscription now produces a 403 on every authenticated route at once, because
 * entitlement is enforced globally rather than on the single controller that used to declare the
 * guard. Unhandled, that is a wall of failed requests and no explanation; the customer has to land
 * where they can fix it.
 */
describe('authInterceptor — subscription handling', () => {
  const open = jest.fn();
  const showHttpError = jest.fn();

  const run = (error: HttpErrorResponse, alreadyThere = false) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: Destinations, useValue: { isOpen: () => alreadyThere, open } },
        { provide: NotificationService, useValue: { showHttpError } },
        { provide: AuthService, useValue: { refreshAccessToken: jest.fn() } },
        { provide: AuthQueueService, useValue: { isRefreshingToken: false } },
        { provide: HttpXsrfTokenExtractor, useValue: { getToken: () => null } },
      ],
    });

    const req = new HttpRequest('GET', '/api/v1/invoices');
    const next: HttpHandlerFn = () => throwError(() => error);

    return TestBed.runInInjectionContext(() =>
      firstValueFrom(authInterceptor(req, next)).catch((e) => e),
    );
  };

  beforeEach(() => {
    open.mockClear();
    showHttpError.mockClear();
  });

  it('sends a suspended tenant to billing', async () => {
    await run(
      new HttpErrorResponse({ status: 403, error: { code: 'FORBIDDEN', messageKey: 'saas.subscription_suspended', params: { status: 'unpaid' } } }),
    );

    expect(open).toHaveBeenCalledWith({ type: 'settings_billing' });
  });

  it('sends a tenant with no subscription there too', async () => {
    await run(new HttpErrorResponse({ status: 403, error: { code: 'FORBIDDEN', messageKey: 'saas.subscription_required', params: {} } }));

    expect(open).toHaveBeenCalledWith({ type: 'settings_billing' });
  });

  it('does not open when already on the billing page', async () => {
    // A dashboard fires a dozen calls in parallel and they all fail together; navigating per
    // failed request would fight the router.
    await run(
      new HttpErrorResponse({ status: 403, error: { code: 'FORBIDDEN', messageKey: 'saas.subscription_suspended', params: { status: 'unpaid' } } }),
      true,
    );

    expect(open).not.toHaveBeenCalled();
  });

  describe('una sesión retenida hasta activar el segundo factor', () => {
    /**
     * Cuando la empresa exige MFA y la persona no lo tiene, `MfaEnrolmentGuard` rechaza toda ruta
     * que no sea la de alta. Sin tratarlo, eso es un panel lleno de errores y ninguna explicación
     * — y la única acción que lo resuelve es justo la que nadie le ha dicho que haga.
     */
    it('lleva a la pantalla donde se activa', async () => {
      await run(
        new HttpErrorResponse({
          status: 403,
          error: { messageKey: 'auth.mfa_required_by_organization' },
        }),
      );

      // La suya: «Seguridad» es la política de la empresa, y a quien no la administra no se le abre.
      expect(open).toHaveBeenCalledWith({ type: 'settings_account_security' });
      expect(showHttpError).toHaveBeenCalledTimes(1);
    });

    it('no navega si ya está allí', async () => {
      await run(
        new HttpErrorResponse({
          status: 403,
          error: { messageKey: 'auth.mfa_required_by_organization' },
        }),
        true,
      );

      expect(open).not.toHaveBeenCalled();
    });

    /**
     * La sesión existe: la retención viaja DENTRO del token, así que renovarlo saldría bien y no
     * cambiaría nada. Por eso es 403 y no 401, y por eso no debe disparar el refresco.
     */
    it('no intenta refrescar la sesión', async () => {
      const error = new HttpErrorResponse({
        status: 403,
        error: { messageKey: 'auth.mfa_required_by_organization' },
      });

      await expect(run(error)).resolves.toBe(error);
    });
  });

  it('leaves an ordinary permission denial alone', async () => {
    await run(new HttpErrorResponse({ status: 403, error: { message: 'Forbidden resource' } }));

    expect(open).not.toHaveBeenCalled();
  });

  it('re-throws so the caller still sees the failure', async () => {
    const error = new HttpErrorResponse({
      status: 403,
      error: { code: 'FORBIDDEN', messageKey: 'saas.subscription_suspended', params: { status: 'unpaid' } },
    });

    await expect(run(error)).resolves.toBe(error);
  });
});


/**
 * A step-up challenge is a 401 about the ACTION. Treating it as an expired session refreshed the
 * session, retried, failed again and could sign the user out.
 */
describe('authInterceptor — step-up challenges', () => {
  it('does not refresh the session for a step-up challenge', async () => {
    const refreshAccessToken = jest.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { refreshAccessToken, authStatus: () => 'authenticated' } },
        { provide: AuthQueueService, useValue: { isRefreshingToken: false } },
        { provide: HttpXsrfTokenExtractor, useValue: { getToken: () => null } },
      ],
    });
    const error = new HttpErrorResponse({
      status: 401,
      error: { messageKey: 'auth.step_up_authentication_required', params: { scope: 'approve_payroll' } },
    });
    const req = new HttpRequest('POST', '/api/v1/payroll/runs/1/approve', {});
    const result = await TestBed.runInInjectionContext(() =>
      firstValueFrom(authInterceptor(req, () => throwError(() => error))).catch((e) => e),
    );
    expect(result).toBe(error);
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });
});

/**
 * QA A-01 / M-12: a 401 that answers a credential check is not an expired session. Refreshing on
 * it replayed the failed attempt and then signed the user out with the dialog still open.
 */
describe('authInterceptor — credential checks', () => {
  const run = async (url: string, body: unknown, authenticated = true) => {
    const refreshAccessToken = jest.fn(() => throwError(() => new Error('refresh failed')));
    const logout = jest.fn(() => of(null));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {
            refreshAccessToken,
            authStatus: () => (authenticated ? 'authenticated' : 'anonymous'),
            isAuthenticated: () => authenticated,
            logout,
          },
        },
        {
          provide: AuthQueueService,
          useValue: {
            isRefreshingToken: false,
            startRefresh: jest.fn(),
            finishRefreshSuccess: jest.fn(),
            finishRefreshError: jest.fn(),
          },
        },
        { provide: HttpXsrfTokenExtractor, useValue: { getToken: () => null } },
      ],
    });
    const error = new HttpErrorResponse({ status: 401, error: body, url });
    const req = new HttpRequest('POST', url, {});
    const result = await TestBed.runInInjectionContext(() =>
      firstValueFrom(authInterceptor(req, () => throwError(() => error))).catch((e) => e),
    );
    return { result, error, refreshAccessToken, logout };
  };

  it('no refresca ni reintenta ante una contraseña incorrecta en el step-up', async () => {
    const { result, error, refreshAccessToken } = await run('http://api/api/v1/auth/step-up', {
      code: 'STEP_UP_INVALID_CREDENTIALS',
    });
    expect(result).toBe(error);
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it('no refresca ante credenciales inválidas en cualquier ruta', async () => {
    const { refreshAccessToken } = await run('http://api/api/v1/other', { code: 'AUTH_INVALID_CREDENTIALS' });
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it('sí refresca un 401 genérico de sesión', async () => {
    const { refreshAccessToken } = await run('http://api/api/v1/invoices', { code: 'UNAUTHORIZED' });
    expect(refreshAccessToken).toHaveBeenCalled();
  });

  it('cierra la sesión de quien la tenía cuando el refresco falla', async () => {
    const { logout } = await run('http://api/api/v1/invoices', { code: 'UNAUTHORIZED' });
    expect(logout).toHaveBeenCalledWith(false, 'expired');
  });

  it('no manda al inicio de sesión a un visitante anónimo, que no tenía sesión que caducar', async () => {
    // QA A7: on the signup page a failed refresh sent the visitor to sign-in and lost the form.
    const { logout } = await run('http://api/api/v1/auth/register-checkout', { code: 'UNAUTHORIZED' }, false);
    expect(logout).not.toHaveBeenCalled();
  });
});
