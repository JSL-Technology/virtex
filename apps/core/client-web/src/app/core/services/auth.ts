import { Injectable, inject, signal, computed } from '@angular/core';
import { Location } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpContext, HttpHeaders } from '@angular/common/http';
import { Router } from '@angular/router';
import {
  Observable,
  catchError,
  map,
  shareReplay,
  switchMap,
  tap,
  of,
  take,
  firstValueFrom,
  timeout,
} from 'rxjs';
import { toObservable } from '@angular/core/rxjs-interop';
import {
  startRegistration,
  startAuthentication,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';

import { API_URL } from '../tokens/api-url.token';
import { RegisterPayload } from '../../shared/interfaces/register-payload.interface';
import { User } from '../../shared/interfaces/user.interface';
import { Passkey } from '../../shared/interfaces/passkey.interface';
import { LoginCredentials } from '../../shared/interfaces/login-credentials.interface';
import { AuthStatus } from '../../shared/enums/auth-status.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';
import { UserPayload } from '../../shared/interfaces/user-payload.interface';
import { NotificationService } from './notification';
import { WebSocketService } from './websocket.service';
import { DialogService } from './dialog.service';
import { ErrorHandlerService } from './error-handler.service';
import { IS_PUBLIC_API } from '../tokens/http-context.tokens';
import { ACTIVE_ORGANIZATION_HEADER, slugFromUrl } from '../tenancy/organization-url';

/** What a social sign-in hands the signup form (`GET /auth/social-register-info`). */
export interface SocialRegisterInfo {
  email: string;
  firstName: string;
  lastName: string;
  provider?: string;
  picture?: string | null;
}

/** The company half of a signup and its plan; see `addCompanyCheckout`. */
export interface AddCompanyPayload {
  organizationName: string;
  countryCode: string;
  taxpayerKind: string;
  taxId: string;
  fiscalProfile?: Record<string, string>;
  industry?: string;
  companySize?: string;
  address: string;
  city: string;
  state: string;
  postalCode?: string;
  planId: string;
  billingPeriod?: string;
}
import { readCsrfCookie } from '../auth/csrf-token';
import { ReturnUrlService } from '../auth/return-url';
import { hasPermission } from '@virtex/shared/util-auth';
import type { PlatformModule, SaasFeatureKey, SignupTaxpayer } from '@virtex/shared/types';
import { TranslateService } from '@ngx-translate/core';
import { LanguageService } from './language';
import { ActivityTrackerService } from './activity-tracker.service';

// H-11 FIX: Backend intentionally omits accessToken/refreshToken from the response body —
// tokens are delivered exclusively via httpOnly cookies. Removing them from the interface
// prevents future developers from "fixing" the type by re-exposing tokens in the body
// (OWASP ASVS 1.5.3; CWE-710).
interface LoginResponse {
  user: User;
  /** The rules the new session lives under, decided by the server from "remember me". */
  session?: SessionPolicy;
}

/**
 * The rules the current session lives under — the server's answer, not a client constant.
 *
 * `persistent`: the person chose "remember me"; the session survives the browser closing and is
 * not signed out for inactivity. `inactivityTimeoutMs`: how long without activity before this
 * client signs out (null for a remembered session). See `SessionPolicyDto` on the API.
 */
export interface SessionPolicy {
  persistent: boolean;
  inactivityTimeoutMs: number | null;
}

/**
 * What the client assumes when a sign-in route has not said: an ordinary session. Never the
 * permissive answer — an unknown session is signed out for inactivity, not kept forever.
 */
export const ORDINARY_SESSION_POLICY: SessionPolicy = {
  persistent: false,
  inactivityTimeoutMs: 15 * 60 * 1000,
};

// H-03 FIX: tempToken removed — pending session ID is delivered only via httpOnly cookie.
interface TwoFactorRequiredResponse {
  require2fa: boolean;
  message: string;
}

type LoginResult = LoginResponse | TwoFactorRequiredResponse;

/**
 * What `GET /auth/session` answers. See the endpoint's own documentation for why every field is
 * needed: together they let the client know the session state without probing for it.
 */
interface SessionSnapshot {
  authenticated: boolean;
  user: User | null;
  /** Whether `POST /auth/refresh` can succeed. Never call it when this is false. */
  refreshable: boolean;
  /** The signed-in session's rules; null when signed out. */
  session?: SessionPolicy | null;
}

function isTwoFactorRequired(res: LoginResult): res is TwoFactorRequiredResponse {
    return (res as TwoFactorRequiredResponse).require2fa === true;
}

/**
 * Why a session ended, when it was not the user's decision.
 *
 * `'expired'`: the refresh token was refused, so the session is gone server-side.
 * `'idle'`: the client signed the user out after a period without activity.
 * `'unverified'`: the API did not answer the session check (down or timed out), so the person is
 *   sent to sign in with an explanation instead of being left on a blank page.
 *
 * A deliberate sign-out passes none of these: there is nothing to explain to someone who pressed
 * "Sign out".
 */
export type SignOutReason = 'expired' | 'idle' | 'unverified';

/**
 * What entering a company did to the session (`AuthService.adoptOrganization`).
 *
 * - `adopted`: the session now describes the company entered.
 * - `refused`: the server answered for another company, and the session now describes that one.
 *   The person no longer belongs to the company entered, or an impersonation cannot follow them
 *   there. The server says neither which, nor whether the company exists.
 * - `signed-out`: the session is gone. The client is signed out, here and in this browser's other
 *   windows, and the sign-in page will say that it expired.
 * - `failed`: the API did not answer, or answered with an error that says nothing about the
 *   session. Nothing changed.
 */
export type OrganizationAdoption = 'adopted' | 'refused' | 'signed-out' | 'failed';

/** The header that names the company a request is about, or none. */
function companyHeader(company: string | null): HttpHeaders | undefined {
  return company ? new HttpHeaders({ [ACTIVE_ORGANIZATION_HEADER]: company }) : undefined;
}

/** How long the bootstrap waits for `GET /auth/session` before treating the API as unreachable. */
const SESSION_RESOLUTION_TIMEOUT_MS = 15_000;
/** How long a failed session check is trusted before the next navigation asks the API again. */
const SESSION_RETRY_AFTER_MS = 5_000;

/**
 * What `register-confirm` answers: the new session's user, and the subscription it opened.
 *
 * The subscription travels so the landing screen can say what actually happened — a trial with
 * nothing charged until a date, or a paid first period — instead of "Payment confirmed" to
 * somebody who was promised a free trial (QA A-11).
 */
export interface RegistrationConfirmation {
  user: User;
  subscription?: {
    status: string | null;
    trial: boolean;
    currentPeriodEnd: string | null;
    planSlug: string | null;
    /** Length of the trial the plan grants; absent from older servers. */
    trialDays?: number | null;
  };
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);
  private location = inject(Location);
  private returnUrl = inject(ReturnUrlService);
  private notificationService = inject(NotificationService);
  private webSocketService = inject(WebSocketService);
  private errorHandlerService = inject(ErrorHandlerService);
  private languageService = inject(LanguageService);
  private translate = inject(TranslateService);
  private activity = inject(ActivityTrackerService);
  private readonly baseUrl = inject(API_URL);

  // URL base de tu API de autenticación.
  private readonly apiUrl = `${this.baseUrl}/auth`;

  // --- Estado Reactivo con Signals ---

  // Almacena la información del usuario actual. Privado para controlar su modificación.
  private _currentUser = signal<User | null>(null);
  // Almacena el estado actual de la autenticación.
  private _authStatus = signal<AuthStatus>(AuthStatus.pending);
  /**
   * The session resolution for this application load — the single source of truth, and the only
   * thing that ever issues a session request.
   *
   * It is a memoised observable rather than a method that fetches, because the old design had no
   * memo at all: `checkAuthStatus()` re-issued the network call on every guard evaluation AND
   * reset the status back to `pending` as it started, which defeated the very caching the guards
   * were written to do. A single page load resolved the session three times over — once from the
   * app initializer and twice more from `canActivateChild`, which Angular runs once per nested
   * child level — each time with a failed request behind it.
   *
   * Every path that establishes or ends a session replaces this with an already-settled
   * `of(true)` / `of(false)`, so the memo and the signals can never disagree, and so a guard
   * evaluated after bootstrap resolves synchronously without touching the network.
   */
  private sessionResolution: Observable<boolean> | null = null;

  /** Guards `listenForForcedLogout` against stacking a new socket subscription per sign-in. */
  private forcedLogoutListenerAttached = false;

  /** The rules the current session lives under, as the server stated them. Null when signed out. */
  private _sessionPolicy = signal<SessionPolicy | null>(null);
  public readonly sessionPolicy = this._sessionPolicy.asReadonly();

  /**
   * Why the last session ended, when the client ended it without navigating — a session found
   * already idle while the application loaded. Read once by the guard that sends the person to
   * the sign-in page, so that page can explain it.
   */
  private pendingSignOutReason: SignOutReason | null = null;

  // --- Selectores Públicos (Computed Signals) ---

  // Expone el usuario actual de forma pública y de solo lectura.
  public readonly currentUser = computed(() => this._currentUser());
  // Expone el estado de autenticación actual de forma pública y de solo lectura.
  public readonly authStatus = computed(() => this._authStatus());
  // Un selector booleano para verificar fácilmente si el usuario está autenticado.
  public readonly isAuthenticated = computed(
    () => this._authStatus() === AuthStatus.authenticated
  );

  // Compatibilidad con código legado usando Observables derivados de Signals
  public isAuthenticated$ = toObservable(this.isAuthenticated);
  public user$ = toObservable(this.currentUser);

  private dialogService = inject(DialogService);


  constructor() {
    this.listenForForcedLogout();

    // Signing out in one tab signs out every tab. Each tab holds its own copy of the session in
    // memory, and the others used to carry on showing the application until their next request
    // failed — which surfaced as "your session has expired", about a sign-out the person chose.
    this.activity.onBroadcast((message) => {
      if (message.type === 'signed-out' && this.isAuthenticated()) {
        this.logout(false, message.reason, { broadcast: false });
      }
    });
  }

  /** The reason to show on the sign-in page for a session this client ended; read once. */
  consumeSignOutReason(): SignOutReason | null {
    const reason = this.pendingSignOutReason;
    this.pendingSignOutReason = null;
    return reason;
  }

  private listenForForcedLogout(): void {
    // Attached once for the lifetime of the service. It used to be re-invoked on every sign-in
    // and on every status check, stacking one more `force-logout` subscription each time — so a
    // single forced logout eventually opened one modal per past re-invocation.
    if (this.forcedLogoutListenerAttached) return;
    this.forcedLogoutListenerAttached = true;

    // Espera a que la conexión esté lista
    this.webSocketService.connectionReady$.pipe(take(1)).subscribe(() => {
      this.webSocketService
        .listen<{ reason: string }>('force-logout')
        .subscribe((data) => {
          this.logout();
          //  Este aviso NO SE MOSTRABA NUNCA. Pasaba por `ModalService.open()`, que se suscribe
          //  a `onConfirm`/`onCancel`/`onCloseModal` mientras `ModalComponent` declara
          //  `confirmed`/`cancelled`/`closed`: la llamada lanzaba `TypeError` antes de adjuntar
          //  nada al DOM. El usuario acababa en la pantalla de acceso sin saber por qué.
          //
          //  `data.reason` es prosa del servidor, ya localizada por el servidor, así que va como
          //  mensaje y no como clave. El título sí es del catálogo.
          void this.dialogService.alert({
            title: 'dialog.session_ended.title',
            message: data.reason,
            variant: 'warning',
          });
        });
    });
  }

  /**
   * Whether the current user holds every one of `requiredPermissions`. Wildcards are honoured
   * (`sales.*` grants `sales.create`, `*` grants everything).
   */
  hasPermissions(requiredPermissions: string[]): boolean {
    const user = this.currentUser();
    return hasPermission(user?.permissions, requiredPermissions);
  }

  /**
   * Whether the active company's plan includes `feature`, as the session states it
   * (`organization.features`). Closed when the session does not say: nothing gated is offered, and
   * the API decides every request anyway (IA-01, IA-02).
   */
  hasFeature(feature: SaasFeatureKey): boolean {
    return this.currentUser()?.organization?.features?.includes(feature) ?? false;
  }

  /**
   * Whether a product the active company works under, in service, runs on `module`, as the session
   * states it (`organization.modules`). Closed when the session does not say, like `hasFeature`:
   * nothing gated by product is offered, and the API decides every request anyway.
   */
  hasModule(module: PlatformModule): boolean {
    return this.currentUser()?.organization?.modules?.includes(module) ?? false;
  }

  /**
   * Refresca el token de acceso utilizando el token de refresco (almacenado en una cookie segura).
   * @returns Un observable que, al completarse, actualiza el estado de autenticación.
   */
  // H5 FIX: Refresh must be POST (state-changing) — backend now requires POST + CSRF.
  //
  // The renewed session describes the company the request names. Without `company`, that is this
  // window's, which the header interceptor adds from its address; the bootstrap and a company being
  // entered name theirs, because the address does not say it yet.
  refreshAccessToken(company: string | null = null): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.apiUrl}/refresh`, {}, {
        withCredentials: true,
        headers: companyHeader(company),
        context: new HttpContext().set(IS_PUBLIC_API, true)
      })
      .pipe(
        tap((response) => {
          if (response?.user) {
            // A renewal, not a sign-in: it must not count as the person doing something.
            this.applyAuthenticated(response.user, response.session, { freshSignIn: false });
          }
        }),
      );
  }

  /**
   * Envía las credenciales del usuario al backend para iniciar sesión.
   * @param credentials Objeto con email, password y recaptchaToken.
   * @returns Un observable que emite el objeto User en caso de éxito.
   */
  login(credentials: LoginCredentials): Observable<User | { require2fa: boolean }> {
    const url = `${this.apiUrl}/login`;
    return this.http
      .post<LoginResult>(url, credentials, {
        withCredentials: true,
        context: new HttpContext().set(IS_PUBLIC_API, true)
      })
      .pipe(
        tap((response) => {
          if (isTwoFactorRequired(response)) {
             // Do not set authenticated yet; pending session cookie set by server
             return;
          }
          if (response.user) {
             this.applyAuthenticated(response.user, response.session);
          }
        }),
        map((response) => {
            if (isTwoFactorRequired(response)) {
                // H-03 FIX: No tempToken — pending session is tracked server-side via httpOnly cookie.
                return { require2fa: true };
            }
            return (response as LoginResponse).user;
        }),
        catchError((err) => this.errorHandlerService.handleError('login', err))
      );
  }

  // H-03 FIX: No tempToken parameter — the server reads the pendingId from the httpOnly cookie.
  verify2fa(code: string): Observable<User> {
      return this.http.post<LoginResponse>(`${this.apiUrl}/verify-2fa`, { code }, {
          withCredentials: true,
          context: new HttpContext().set(IS_PUBLIC_API, true)
      }).pipe(
          tap((response) => this.applyAuthenticated(response.user, response.session)),
          map((response) => response.user),
          catchError((err) => this.errorHandlerService.handleError('verify2fa', err))
      );
  }

  sendPhoneOtp(phoneNumber: string): Observable<{ message: string }> {
      return this.http.post<{ message: string }>(`${this.apiUrl}/send-phone-otp`, { phoneNumber });
  }

  verifyPhoneOtp(code: string, phoneNumber: string): Observable<{ message: string }> {
      return this.http.post<{ message: string }>(`${this.apiUrl}/verify-phone`, { code, phoneNumber });
  }

  /**
   * A verification code for somebody who is not signed in yet.
   *
   * `recipient` carries what the registration wizard already knows: the first name it collected on
   * the previous step, the language the reader chose, and the country they are registering in. The
   * server had none of it, so every registration email opened "Hola Usuario" and its magic link
   * pointed at `/es/do/…` whatever language the reader had picked.
   */
  sendPublicVerification(
    target: string,
    type: string,
    recaptchaToken?: string,
    recipient?: { firstName?: string; language?: string; country?: string },
  ): Observable<{ message: string }> {
    const body: Record<string, string> = { target, type };
    if (recaptchaToken) body['recaptchaToken'] = recaptchaToken;
    if (recipient?.firstName) body['firstName'] = recipient.firstName;
    if (recipient?.language) body['language'] = recipient.language;
    if (recipient?.country) body['country'] = recipient.country;
    return this.http.post<{ message: string }>(`${this.apiUrl}/send-public-verification`, body, {
      context: new HttpContext().set(IS_PUBLIC_API, true),
    });
  }

  verifyPublicCode(target: string, type: string, code: string, recaptchaToken?: string): Observable<{ message: string; preVerifiedToken: string }> {
    const body: Record<string, string> = { target, type, code };
    if (recaptchaToken) body['recaptchaToken'] = recaptchaToken;
    return this.http.post<{ message: string; preVerifiedToken: string }>(`${this.apiUrl}/verify-public-code`, body, {
      context: new HttpContext().set(IS_PUBLIC_API, true),
    });
  }

  confirmEmailMagicLink(token: string): Observable<{ preVerifiedToken: string }> {
    return this.http.post<{ preVerifiedToken: string }>(`${this.apiUrl}/confirm-email-magic-link`, { token }, {
      context: new HttpContext().set(IS_PUBLIC_API, true)
    });
  }

  /**
   * Whose a tax number is, asked while signing up with the proof the e-mail was verified: a company's
   * registered name, so nobody types it; of a person, only whether the name given is the registered one.
   */
  signupTaxpayer(asked: { email: string; emailVerificationCode: string; countryCode: string; taxId: string; name: string }): Observable<SignupTaxpayer> {
    return this.http.post<SignupTaxpayer>(`${this.apiUrl}/register-taxpayer`, asked, { context: new HttpContext().set(IS_PUBLIC_API, true) });
  }

  /**
   * Home Realm Discovery: ask the backend whether an enterprise SSO connection exists for the
   * email's domain. Returns the absolute start URL to redirect the browser to when it does.
   */
  discoverSso(email: string): Observable<{ ssoAvailable: boolean; idpName?: string; startUrl?: string }> {
    return this.http.post<{ ssoAvailable: boolean; idpName?: string; startUrl?: string }>(
      `${this.apiUrl}/sso/discover`,
      { email },
      { context: new HttpContext().set(IS_PUBLIC_API, true) },
    );
  }

  /**
   * Payment-first signup: validates the registration and returns a Stripe
   * Checkout URL. No account is created until the payment completes — so an
   * abandoned checkout leaves no orphan account behind.
   */
  registerCheckout(payload: RegisterPayload & { planId: string }): Observable<{ url: string | null }> {
    return this.http.post<{ url: string | null }>(`${this.apiUrl}/register-checkout`, payload, {
      withCredentials: true,
      context: new HttpContext().set(IS_PUBLIC_API, true),
    });
  }

  /**
   * Someone already signed in adds another company: the company fields and the plan only — the
   * identity is the session's. Answers with the Stripe Checkout URL; the company exists once the
   * payment is confirmed, through the same `register-confirm` as a signup.
   */
  addCompanyCheckout(payload: AddCompanyPayload): Observable<{ url: string | null }> {
    return this.http.post<{ url: string | null }>(`${this.apiUrl}/add-company-checkout`, payload, {
      withCredentials: true,
    });
  }

  /**
   * Finalizes signup after returning from Stripe Checkout. The backend creates
   * the account and sets auth cookies (auto-login); we hydrate the session.
   */
  confirmRegistration(sessionId: string): Observable<RegistrationConfirmation> {
    return this.http
      .post<RegistrationConfirmation>(`${this.apiUrl}/register-confirm`, { sessionId }, {
        withCredentials: true,
        context: new HttpContext().set(IS_PUBLIC_API, true),
      })
      .pipe(tap((response) => this.applyAuthenticated(response.user)));
  }

  // Turning two-factor authentication on and off is `SecurityService`'s (Settings › Security). A
  // copy here, untyped and called by nobody, had drifted from it.

  // ------------------------------------------------------------------
  // Session lifecycle
  // ------------------------------------------------------------------

  /**
   * Resolve who is signed in. Safe to call from anywhere, any number of times.
   *
   * The first call performs the bootstrap; every later one replays its result, synchronously,
   * without a request. That is what makes the guards cheap enough to leave on every route: they
   * can each ask, and the question is only ever answered once per application load.
   */
  resolveSession(): Observable<boolean> {
    return (this.sessionResolution ??= this.readSession().pipe(
      // refCount:false — the result must survive the app initializer unsubscribing, otherwise the
      // first guard to run would re-trigger the whole bootstrap.
      shareReplay({ bufferSize: 1, refCount: false }),
    ));
  }

  /**
   * Discard the memoised result and read the session again.
   *
   * For the cases where the PRINCIPAL itself changed underneath us and the client must see it now
   * — enabling or disabling a second factor, editing the profile, switching organization. Routing
   * must never call this: that is what `resolveSession()` is for.
   */
  reloadSession(): Observable<boolean> {
    this.sessionResolution = null;
    return this.resolveSession();
  }

  /**
   * Make the session describe the company this window is entering.
   *
   * The session describes the company of the window that asks. Entering another one — the company
   * switcher, a link, the back button — changes what the window may do: permissions, products and
   * modules, plan, availability, country, currency and time zone. Without this the window kept the
   * company it came from until the next renewal. The menu offered what the new company does not
   * have and hid what it has, and amounts and dates read in the other company's calendar.
   *
   * The company is named here, explicitly: while the navigation runs, the window's address is still
   * the company it leaves. An access token that lapsed in the meantime is renewed for the same
   * company. The socket is not reopened and no activity is recorded: the session is the same one.
   *
   * See {@link OrganizationAdoption} for the four outcomes. On `failed` nothing changes, so the
   * window stays where it was. Showing the company it enters with the rights of the one it leaves
   * is exactly what this exists to stop.
   */
  adoptOrganization(slug: string): Observable<OrganizationAdoption> {
    const outcome = (user: User): OrganizationAdoption =>
      user.organization?.slug === slug ? 'adopted' : 'refused';

    return this.http
      .get<SessionSnapshot>(`${this.apiUrl}/session`, {
        withCredentials: true,
        headers: companyHeader(slug),
        context: new HttpContext().set(IS_PUBLIC_API, true),
      })
      .pipe(
        timeout(SESSION_RESOLUTION_TIMEOUT_MS),
        switchMap((snapshot): Observable<OrganizationAdoption> => {
          if (snapshot.authenticated && snapshot.user) {
            this.describeSession(snapshot.user, snapshot.session);
            return of(outcome(snapshot.user));
          }
          if (snapshot.refreshable) {
            // The renewal adopts what it answers (`refreshAccessToken`), for the company named.
            // Another request of this window may be renewing at the same moment; the server
            // tolerates a concurrent rotation (`SessionService`, RFC 9700 §4.14.2), as it does for
            // the bootstrap.
            return this.refreshAccessToken(slug).pipe(
              map((response): OrganizationAdoption =>
                response?.user ? outcome(response.user) : this.sessionLostWhileEntering(),
              ),
              catchError((error: unknown) => of(this.renewalFailedWhileEntering(error))),
            );
          }
          return of(this.sessionLostWhileEntering());
        }),
        catchError(() => of<OrganizationAdoption>('failed')),
      );
  }

  /**
   * A renewal that failed while entering a company. Refused (401: expired, revoked, replayed or
   * bound to another device, and the server has cleared the cookies), the session is gone.
   * Anything else — no answer, a server error, too many requests — says nothing about the session,
   * so nothing changes.
   */
  private renewalFailedWhileEntering(error: unknown): OrganizationAdoption {
    if (error instanceof HttpErrorResponse && error.status === 401) {
      return this.sessionLostWhileEntering();
    }
    return 'failed';
  }

  /**
   * The session ended while this window was entering a company. It ends as when a renewal is
   * refused in the middle of the work (`authInterceptor`): here and in this browser's other windows,
   * which share its cookies. The guard that asked sends the person to sign in, and the page says
   * why.
   */
  private sessionLostWhileEntering(): OrganizationAdoption {
    this.endSessionLocally('expired', true);
    this.pendingSignOutReason = 'expired';
    return 'signed-out';
  }

  /**
   * The bootstrap itself: one request, and a second one only when the server has said it can
   * succeed.
   *
   * `GET /auth/session` always answers 200 — "signed out" is an answer, not an error — and says
   * whether a silent refresh is possible. So the three outcomes are all quiet:
   *
   *   authenticated              → one request, done.
   *   expired access token       → session + refresh, both 200.
   *   never signed in / signed out → one request, and NO refresh attempt.
   *
   * That last line is the whole point. The previous implementation could not tell those two apart
   * — it asked a protected endpoint, read the 401 as "maybe just expired", and fired a refresh to
   * find out — so a visitor sitting on the login screen produced a 401 followed by a 400, 401 or
   * 403, three times over.
   */
  private readSession(): Observable<boolean> {
    // The session describes the company of the window that asks. At bootstrap the router has not
    // navigated yet, so the header interceptor has no company to send: the address bar is the only
    // place that says it. Without this the first answer described the token's company — perhaps
    // another window's — with its permissions, products and calendar, until the first renewal.
    const company = slugFromUrl(this.location.path());
    return this.http
      .get<SessionSnapshot>(`${this.apiUrl}/session`, {
        withCredentials: true,
        headers: companyHeader(company),
        context: new HttpContext().set(IS_PUBLIC_API, true),
      })
      .pipe(
        // A server that never answers used to hold the bootstrap forever: the app initializer
        // waits on this observable, so the page stayed blank with no message (QA C-02). After the
        // limit the error path below takes over, exactly as for an unreachable API.
        timeout(SESSION_RESOLUTION_TIMEOUT_MS),
        switchMap((snapshot) => {
          if (snapshot.authenticated && snapshot.user) {
            if (this.idledOut(snapshot.session)) return of(this.endIdleSessionOnLoad());
            return of(this.applyAuthenticated(snapshot.user, snapshot.session, { freshSignIn: false }));
          }

          if (snapshot.refreshable) {
            // `refreshAccessToken()` adopts the principal itself on success, so this only has to
            // report the outcome — applying it twice would re-open the socket for no reason.
            return this.refreshAccessToken(company).pipe(
              map((response) => {
                if (!response?.user) return this.applySignedOut();
                // Checked AFTER the refresh, because only the refresh says what kind of session
                // this is — and a session left idle past its window must not be restored by the
                // reload that follows. That reload used to be exactly how a person signed out for
                // inactivity found themselves back on the dashboard.
                if (this.idledOut(response.session)) return this.endIdleSessionOnLoad();
                return true;
              }),
              // The refresh token was revoked, replayed or expired between being issued and being
              // used. The server has already cleared the cookies; we only have to agree.
              catchError(() => of(this.applySignedOut())),
            );
          }

          return of(this.applySignedOut());
        }),
        catchError((error: HttpErrorResponse | Error) => {
          // The API is unreachable or failing. We do not KNOW that the user is signed out — we
          // only know we could not find out. Unlike every other outcome above, that IS an
          // anomaly, so it gets one line in the console; and unlike them it is not an answer
          // worth keeping for long, so the memo is dropped shortly after and the next navigation asks again rather than
          // pinning the app to the login screen for the rest of the session over one bad
          // response. The order matters: `applySignedOut` pins the memo, so it is cleared after.
          const status = error instanceof HttpErrorResponse ? `HTTP ${error.status}` : error.name;
          console.warn(`No se pudo resolver la sesión (${status}).`);
          const signedOut = this.applySignedOut();
          // Said on the sign-in page the guard sends them to; without it a dead API looked like a
          // silent sign-out, or — when the guard asked again and hung — like a blank page (C-02).
          this.pendingSignOutReason = 'unverified';
          // Kept for a moment so the guard that runs right now redirects at once instead of asking
          // a dead API again (which used to hang the navigation); dropped after that so the next
          // navigation does ask, and a recovered API is noticed.
          setTimeout(() => (this.sessionResolution = null), SESSION_RETRY_AFTER_MS);
          return of(signedOut);
        }),
      );
  }

  /**
   * Adopt a signed-in principal. Every entry point into an authenticated state goes through here
   * — bootstrap, refresh, login, 2FA, signup — so none of them can forget a step.
   */
  private applyAuthenticated(
    user: User,
    policy?: SessionPolicy | null,
    options: { freshSignIn?: boolean } = {},
  ): boolean {
    const { freshSignIn = true } = options;
    if (freshSignIn) {
      // A sign-in is activity, and must be recorded at once: a record left from an earlier
      // session would otherwise sign this one out as soon as it began.
      this.activity.touch(true);
    }
    this.describeSession(user, policy);

    this.webSocketService.connect();
    this.webSocketService.emit('user-status', { isOnline: true });
    this.listenForForcedLogout();
    return true;
  }

  /**
   * What the session says, adopted: the principal, the session's rules and the language and
   * locale they bring. Signing in and entering a company both go through here; only signing in
   * opens the socket and counts as activity (`applyAuthenticated`).
   */
  private describeSession(user: User, policy?: SessionPolicy | null): void {
    // The server's statement wins. A route that did not make one (a passkey sign-in) keeps what is
    // known, and an unknown session is an ordinary one.
    this._sessionPolicy.set(policy ?? this._sessionPolicy() ?? ORDINARY_SESSION_POLICY);
    this._currentUser.set(user);
    this._authStatus.set(AuthStatus.authenticated);
    this.sessionResolution = of(true);

    // The account's stored language wins over whatever this device guessed.
    //
    // Nothing used to read `preferredLanguage` when a session was restored, so a user whose
    // profile said English, opening the application in a private window, resolved to Spanish —
    // and the language service's sync effect then OVERWROTE the profile with that guess. The
    // server's answer was destroyed by the client's assumption on every visit from a new device.
    // The tenant's locale context travels with it: country, currency and timezone are what make
    // an amount and a posting date render correctly, and the browser cannot infer any of them.
    this.languageService.applySessionPreference(
      user.id,
      user.preferredLanguage,
      user.localeContext,
    );
  }

  /**
   * The local half of ending a session: the principal, the activity record and, when `broadcast`,
   * this browser's other windows, which share the cookies and so the session. Where the person goes
   * next is the caller's: `logout` navigates to the sign-in page, a guard answers with it.
   */
  private endSessionLocally(reason: SignOutReason | undefined, broadcast: boolean): void {
    this.webSocketService.emit('user-status', { isOnline: false });
    this.applySignedOut();
    this.activity.clear();
    if (broadcast) {
      this.activity.broadcast({ type: 'signed-out', reason });
    }
  }

  /** The mirror image: the single way the client enters a signed-out state. */
  private applySignedOut(): boolean {
    this._sessionPolicy.set(null);
    this._currentUser.set(null);
    this._authStatus.set(AuthStatus.unauthenticated);
    this.sessionResolution = of(false);

    // The device keeps the language it is reading in; the profile is no longer ours to write.
    this.languageService.detachSession();

    this.webSocketService.disconnect();
    return false;
  }

  /** Whether a session of this kind has already gone longer without activity than it may. */
  private idledOut(policy: SessionPolicy | null | undefined): boolean {
    const timeout = (policy ?? ORDINARY_SESSION_POLICY).inactivityTimeoutMs;
    if (timeout === null) return false;
    const idleFor = this.activity.idleForMs();
    return idleFor !== null && idleFor >= timeout;
  }

  /**
   * End, while the application loads, a session found already idle past its window: revoke it on
   * the server, settle as signed out, and leave the reason for the sign-in page.
   */
  private endIdleSessionOnLoad(): boolean {
    this.pendingSignOutReason = 'idle';
    this.revokeServerSession();
    this.activity.clear();
    this.activity.broadcast({ type: 'signed-out', reason: 'idle' });
    return this.applySignedOut();
  }

  // H12 FIX: Token is now read from the httpOnly social_register_token cookie by the backend;
  // do not pass it as a query param (URLs leak to browser history, server logs, Referer).
  getSocialRegisterInfo(): Observable<SocialRegisterInfo> {
      return this.http.get<SocialRegisterInfo>(`${this.apiUrl}/social-register-info`, {
          withCredentials: true,
          context: new HttpContext().set(IS_PUBLIC_API, true)
      });
  }

  // 🔥 Añadir método para obtener permisos como observable
  getPermissions$(): Observable<string[]> {
    return this.user$.pipe(map((user) => user?.permissions || []));
  }

  /**
   * Registra un nuevo usuario en el sistema.
   * @param payload Objeto con los datos del nuevo usuario.
   * @returns Un observable que emite el objeto User del usuario recién creado.
   */

  /**
   * Cierra la sesión del usuario tanto en el frontend como en el backend.
   * @param notifyBackend Si es true, envía una petición de logout al backend. Si es false, solo limpia el estado local.
   */
  logout(
    notifyBackend = true,
    reason?: SignOutReason,
    options: { broadcast?: boolean } = {},
  ): void {
    const { broadcast = true } = options;
    // 1. Limpiar estado local inmediatamente para asegurar respuesta rápida de UI.
    // `applySignedOut` also pins the memoised session resolution to "signed out", so the guards
    // that run during the redirect below settle without a request — and, because the server
    // clears the session marker cookie, a later hard reload is told `refreshable: false` and does
    // not probe either.
    this.endSessionLocally(reason, broadcast);
    // The sign-in page the user lands on must be in the language they were just using. The
    // language lives in one place — `LanguageService` — rather than being re-derived here from a
    // storage key this file also had to know the name of.
    /**
     * Why the session ended travels with the redirect.
     *
     * Being returned to the sign-in page with nothing said is indistinguishable from having
     * clicked the wrong thing. The two cases that are not the user's doing — a refresh that
     * failed, and an idle timeout — say so on the page they land on, in their own language,
     * rather than leaving them to guess whether their work was saved or whether they typed
     * something wrong. A deliberate sign-out passes no reason and says nothing, because there is
     * nothing to explain.
     */
    //
    // A session that ended on its own also carries where the person was, so signing back in
    // returns them to that page instead of the home page (see `ReturnUrlService`). A deliberate
    // sign-out forgets any destination: whoever signs in next starts at home.
    const queryParams: Record<string, string> = {};
    if (reason) {
      queryParams['reason'] = reason;
      const destination = this.returnUrl.remember(this.router.url);
      if (destination) queryParams['returnUrl'] = destination;
    } else {
      this.returnUrl.clear();
    }
    this.router.navigate([`/${this.languageService.currentLanguage()}/auth/login`], { queryParams });

    // H5 FIX: The backend /logout endpoint is protected by CsrfGuard, which requires the
    // X-XSRF-TOKEN header to match the signed XSRF-TOKEN cookie. navigator.sendBeacon cannot set
    // custom headers, so the previous beacon-based logout was rejected with 403 — and because
    // sendBeacon returns true once the request is merely *queued* (not delivered), the fetch
    // fallback never ran. The session (and its refresh token) could stay alive server-side while
    // the UI showed the user as logged out.
    //
    // We now use fetch() with `keepalive: true`, which both survives tab close/navigation (like a
    // beacon) AND lets us attach the CSRF header, so the server actually revokes the session.
    // (OWASP Session Management logout; OWASP CSRF Prevention; CWE-613/CWE-352.)
    if (notifyBackend) {
      this.revokeServerSession();
    }
  }

  /**
   * Best-effort server-side session revocation that satisfies the CSRF guard.
   * Uses keepalive fetch (survives unload) when available, otherwise falls back to HttpClient.
   */
  private revokeServerSession(): void {
    // `refresh/revoke`, not `logout`: it identifies the session by the refresh cookie, so it works
    // when the access token has already expired — which is exactly when the inactivity sign-out
    // fires. `logout` answered 401 then, ended nothing, and the next reload renewed the session.
    const url = `${this.apiUrl}/refresh/revoke`;
    // Read through the same helper the interceptor uses. This used to go through Angular's
    // `HttpXsrfTokenExtractor`, which only knows the unprefixed `XSRF-TOKEN` name — so in every
    // deployment, where the cookie is `__Host-XSRF-TOKEN`, it found nothing and the keepalive
    // path silently never ran.
    const xsrfToken = readCsrfCookie();

    const canKeepaliveFetch =
      typeof fetch === 'function' &&
      // keepalive must be supported AND we must have a CSRF token to satisfy CsrfGuard.
      !!xsrfToken;

    if (canKeepaliveFetch) {
      fetch(url, {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-XSRF-TOKEN': xsrfToken as string,
        },
        body: '{}',
      })
        .then((response) => {
          // `fetch` resolves on ANY status. A refused request (a stale CSRF token, say) revoked
          // nothing, so it is retried through HttpClient, whose interceptor refreshes the token.
          if (!response.ok) this.logoutViaHttpClient(url);
        })
        .catch(() => {
          // Network/unload failure — fall back to a tracked HttpClient request below.
          this.logoutViaHttpClient(url);
        });
      return;
    }

    this.logoutViaHttpClient(url);
  }

  private logoutViaHttpClient(url: string): void {
    // HttpClient routes through the auth interceptor, which attaches X-XSRF-TOKEN automatically.
    this.http.post(url, {}, {
      withCredentials: true,
      context: new HttpContext().set(IS_PUBLIC_API, true),
    }).pipe(
      catchError((err: HttpErrorResponse) => {
        // A 401/403 here means the session/token is already invalid server-side — i.e. there is
        // nothing left to revoke, so the logout effectively succeeded. Only a real failure
        // (network error, 5xx) warrants warning the user.
        if (err.status !== 401 && err.status !== 403) {
          this.notificationService.showWarning('core.services.session_could_not_closed_server_close');
        }
        return of(null);
      })
    ).subscribe();
  }

  // ------------------------------------------------------------------
  // WebAuthn (Passkeys)
  // ------------------------------------------------------------------

  async registerPasskey(): Promise<void> {
    try {
      // 1. Get options from backend
      const options = await firstValueFrom(this.http.get<PublicKeyCredentialCreationOptionsJSON>(`${this.apiUrl}/webauthn/register/options`));

      // 2. Pass options to browser
      const credential = await startRegistration({ optionsJSON: options });

      // 3. Send credential to backend. It is wrapped in `{ credential }` to match
      //    `VerifyWebAuthnRegistrationDto` (and the login-verify flow): the global ValidationPipe
      //    runs `whitelist` + `forbidNonWhitelisted`, so a flat payload was rejected 400 — every
      //    field «not allowed» and `credential` «missing».
      await firstValueFrom(this.http.post(`${this.apiUrl}/webauthn/register/verify`, { credential }));

      this.notificationService.showSuccess('core.services.passkey_registered');
    } catch (error) {
      // Passkey registration failed
      this.notificationService.showError('core.services.passkey_could_not_registered');
      throw error;
    }
  }

  /** The caller's registered passkeys, as the account-security screen lists them. */
  listPasskeys(): Observable<Passkey[]> {
    return this.http.get<Passkey[]>(`${this.apiUrl}/webauthn/credentials`);
  }

  /** Rename one of the caller's passkeys. */
  renamePasskey(id: string, name: string): Observable<Passkey> {
    return this.http.patch<Passkey>(`${this.apiUrl}/webauthn/credentials/${id}`, { name });
  }

  /** Revoke one of the caller's passkeys. Guarded by step-up at the route (`REMOVE_PASSKEY`). */
  deletePasskey(id: string): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/webauthn/credentials/${id}`);
  }

  // ── Desktop browser-handoff sign-in ────────────────────────────────────────
  // Electron cannot run a passkey ceremony (no platform authenticator), so the desktop delegates
  // sign-in to the system browser and redeems the result here. See `DesktopHandoffService`.

  /** Read a handoff's user code and status, for the browser consent screen. */
  desktopHandoffInfo(handoffId: string): Observable<{ userCode: string; status: string }> {
    return this.http.get<{ userCode: string; status: string }>(
      `${this.apiUrl}/desktop/info`, { params: { handoff: handoffId } },
    );
  }

  /** From the signed-in browser, authorise a desktop handoff after the user confirmed its code. */
  approveDesktopHandoff(handoffId: string): Observable<{ success: boolean }> {
    return this.http.post<{ success: boolean }>(`${this.apiUrl}/desktop/approve`, { handoffId }, { withCredentials: true });
  }

  /** Open a handoff. `codeChallenge` is the base64url SHA-256 of a PKCE verifier the caller holds. */
  startDesktopHandoff(codeChallenge: string): Observable<{ handoffId: string; userCode: string; expiresInMs: number }> {
    return this.http.post<{ handoffId: string; userCode: string; expiresInMs: number }>(
      `${this.apiUrl}/desktop/start`, { codeChallenge },
      { context: new HttpContext().set(IS_PUBLIC_API, true) },
    );
  }

  /**
   * Poll an approved handoff. While the browser has not approved, resolves `pending`; once approved,
   * the server sets this desktop's session cookies and the signed-in user is applied here.
   */
  exchangeDesktopHandoff(handoffId: string, codeVerifier: string): Observable<'pending' | 'approved'> {
    return this.http.post<{ status: 'pending' } | { status: 'approved'; user: User }>(
      `${this.apiUrl}/desktop/exchange`, { handoffId, codeVerifier },
      { context: new HttpContext().set(IS_PUBLIC_API, true), withCredentials: true },
    ).pipe(map((res) => {
      if (res.status === 'approved') { this.applyAuthenticated(res.user); return 'approved' as const; }
      return 'pending' as const;
    }));
  }

  async loginWithPasskey(email?: string): Promise<User | null> {
    try {
      // 1. Get options from backend
      // The options, and the id of the challenge the server holds for them (`challengeId`).
      const options = await firstValueFrom(this.http.post<PublicKeyCredentialRequestOptionsJSON & { challengeId: string }>(`${this.apiUrl}/webauthn/login/options`, { email }, {
          context: new HttpContext().set(IS_PUBLIC_API, true)
      }));

      // 2. Pass options to browser
      const credential = await startAuthentication({ optionsJSON: options });

      // 3. Send credential to backend for verification and login
      // Add challengeId which was returned in options
      const body = {
        credential,
        challengeId: options.challengeId
      };

      const response = await firstValueFrom(this.http.post<LoginResponse>(`${this.apiUrl}/webauthn/login/verify`, body, {
          withCredentials: true,
          context: new HttpContext().set(IS_PUBLIC_API, true)
      }));

      if (response.user) {
        this.applyAuthenticated(response.user);
      }
      return response.user;
    } catch (error) {
      // Passkey login failed
      this.notificationService.showError('core.services.signing_with_passkey_failed');
      throw error;
    }
  }

  /**
   * Inicia el flujo de recuperación de contraseña.
   * @param email El correo electrónico del usuario.
   * @returns Un observable que emite un mensaje de confirmación del backend.
   */
  forgotPassword(
    email: string,
    recaptchaToken: string
  ): Observable<{ message: string }> {
    const url = `${this.apiUrl}/forgot-password`;
    return this.http
      .post<{ message: string }>(url, { email, recaptchaToken }, {
        context: new HttpContext().set(IS_PUBLIC_API, true)
      })
      .pipe(catchError((err) => this.errorHandlerService.handleError('forgotPassword', err)));
  }

  /**
   * Envía la nueva contraseña y el token de reseteo al backend.
   *
   * `twoFactorCode` viaja cuando la cuenta tiene segundo factor. Recuperar la contraseña era el
   * único camino que reemplazaba una credencial con solo acceso al buzón: quien controlara el
   * correo de una cuenta con 2FA podía cambiarle la contraseña sin presentar el factor. No le
   * daba una sesión —el inicio de sesión sigue pidiendo el código— pero sí dejaba fuera de su
   * propia cuenta a la persona legítima. El servidor lo exige ahora; el cliente lo pregunta
   * cuando el servidor responde que falta, y acepta también un código de respaldo, para que
   * perder el teléfono no signifique perder la cuenta.
   *
   * @param token El token recibido por el usuario (generalmente en la URL).
   * @param password La nueva contraseña.
   * @param twoFactorCode Código TOTP o de respaldo, si la cuenta tiene 2FA activo.
   */
  /**
   * Lift a sign-in lockout with the token from the emailed link (QA C-09). Signs nobody in.
   */
  unlockAccount(token: string): Observable<{ messageKey: string }> {
    return this.http
      .post<{ messageKey: string }>(`${this.apiUrl}/unlock-account`, { token }, {
        context: new HttpContext().set(IS_PUBLIC_API, true),
      })
      .pipe(catchError((err) => this.errorHandlerService.handleError('unlockAccount', err)));
  }

  resetPassword(token: string, password: string, twoFactorCode?: string): Observable<User> {
    const url = `${this.apiUrl}/reset-password`;
    return this.http
      .post<User>(url, twoFactorCode ? { token, password, twoFactorCode } : { token, password }, {
        context: new HttpContext().set(IS_PUBLIC_API, true)
      })
      .pipe(catchError((err) => this.errorHandlerService.handleError('resetPassword', err)));
  }

  // **** ✅ NUEVO MÉTODO AÑADIDO ****
  /**
   * Set the password an invitation was sent for, and sign in.
   *
   * `recaptchaToken` is REQUIRED by the endpoint. The page obtained one and then called this
   * method without it, so the bot check on a public endpoint that issues auth cookies was never
   * applied — the control was computed and discarded.
   */
  setPasswordFromInvitation(
    token: string,
    password: string,
    recaptchaToken: string
  ): Observable<{ user: User }> {
    const url = `${this.apiUrl}/set-password-from-invitation`;
    return this.http
      .post<{ user: User }>(url, { token, password, recaptchaToken }, {
        withCredentials: true,
        context: new HttpContext().set(IS_PUBLIC_API, true)
      })
      .pipe(
        tap((response) => {
          // Setting the password also signs the user in, so it goes through the one funnel:
          // setting the two signals by hand skipped the socket connection, the forced-logout
          // listener and the language the account is configured in.
          this.applyAuthenticated(response.user);
        }),
        catchError((err) => this.errorHandlerService.handleError('setPasswordFromInvitation', err))
      );
  }

  // H4/H-02 FIX: Token submitted in POST body — never in URL path/query to prevent
  // leakage in server logs, browser history, and Referer headers (CWE-598; OWASP ASVS 2.1.7).
  getInvitationDetails(token: string): Observable<{ firstName: string }> {
    const url = `${this.apiUrl}/invitation/details`;
    return this.http
      .post<{ firstName: string }>(url, { token }, {
        context: new HttpContext().set(IS_PUBLIC_API, true)
      })
      .pipe(catchError((err) => this.errorHandlerService.handleError('getInvitationDetails', err)));
  }

  // --- NUEVOS MÉTODOS ---

  /**
   * Invita a un nuevo usuario al sistema.
   */
  inviteUser(payload: UserPayload): Observable<User> {
    // Nota: El backend creará este usuario con estado 'PENDING'.
    return this.http.post<User>(`${this.usersUrl}/invite`, payload);
  }

  // H6 FIX: User management operations belong to /users not /auth.
  private get usersUrl(): string {
    return `${this.baseUrl}/users`;
  }

  updateUser(id: string, payload: UserPayload): Observable<User> {
    return this.http.patch<User>(`${this.usersUrl}/${id}`, payload);
  }

  updateUserStatus(id: string, status: UserStatus): Observable<User> {
    return this.http.patch<User>(`${this.usersUrl}/${id}/status`, { status });
  }

  deleteUser(id: string): Observable<void> {
    return this.http.delete<void>(`${this.usersUrl}/${id}`);
  }

  // --- NUEVOS MÉTODOS PARA SUPLANTACIÓN ---
  impersonate(userId: string): Observable<User> {
    return this.http
      .post<{ user: User }>(
        `${this.apiUrl}/impersonate`,
        { userId },
        { withCredentials: true }
      )
      .pipe(
        tap((response) => {
          // Through the funnel: impersonation swaps the principal, so the socket must reconnect
          // as the new one and the interface must follow THAT account's language.
          this.applyAuthenticated(response.user);
          this.notificationService.showSuccess(
            this.translate.instant('auth.impersonation.started', { name: response.user.firstName }),
          );
          // Usar Router en lugar de recarga forzada
          this.router.navigateByUrl('/', { skipLocationChange: true }).then(() => {
            this.router.navigate(['/overview']);
          });
        }),
        map((response) => response.user),
        catchError((err) => this.errorHandlerService.handleError('impersonate', err))
      );
  }

  stopImpersonation(): Observable<User> {
    return this.http
      .post<{ user: User }>(
        `${this.apiUrl}/stop-impersonation`,
        {},
        { withCredentials: true }
      )
      .pipe(
        tap((response) => {
          this.applyAuthenticated(response.user);
          this.notificationService.showSuccess(
            this.translate.instant('auth.impersonation.stopped'),
          );
          // Usar Router en lugar de recarga forzada
          this.router.navigateByUrl('/', { skipLocationChange: true }).then(() => {
            this.router.navigate(['/overview']);
          });
        }),
        map((response) => response.user),
        catchError((err) => this.errorHandlerService.handleError('stopImpersonation', err))
      );
  }

  // H8 FIX: changePassword is an authenticated endpoint; removing IS_PUBLIC_API allows the
  // interceptor to attach cookies/XSRF and trigger a token refresh on 401 if needed.
  // The step-up proof travels as an httpOnly cookie set by /auth/verify-password, so there is
  // no token for the caller to carry and none for an XSS to steal.
  changePassword(data: { currentPassword: string; newPassword: string }): Observable<{ message: string }> {
      const body = data;
      return this.http.post<{ message: string }>(`${this.apiUrl}/change-password`, body).pipe(
          catchError((err) => this.errorHandlerService.handleError('changePassword', err))
      );
  }
}
