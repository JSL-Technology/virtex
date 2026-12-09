import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';

import { AuthService, OrganizationAdoption } from './auth';
import { ActivityTrackerService } from './activity-tracker.service';
import { API_URL } from '../tokens/api-url.token';
import { NotificationService } from './notification';
import { WebSocketService } from './websocket.service';
import { ErrorHandlerService } from './error-handler.service';
import { AuthStatus } from '../../shared/enums/auth-status.enum';

/**
 * How the client resolves "who is signed in?" — one request, and one only.
 *
 * The behaviour these tests describe replaced a bootstrap that, on the login page, issued a 401
 * and then a 400/401/403 to answer a question nobody could see the answer to, and did it three
 * times per page load: once from the app initializer and twice more from `canActivateChild`,
 * which Angular evaluates once per nested child level.
 *
 * Two properties fix that, and both are asserted here because both are easy to lose: the client
 * asks an endpoint that always answers, and it asks it once.
 */
describe('AuthService — session bootstrap', () => {
  const API = 'http://test-api/v1';
  let service: AuthService;
  let httpMock: HttpTestingController;

  const webSocket = {
    connectionReady$: new Subject(),
    connect: jest.fn(),
    emit: jest.fn(),
    listen: jest.fn().mockReturnValue(new Subject()),
    disconnect: jest.fn(),
  };

  /** The window's address, as `Location.path()` reads it. */
  let windowPath = '';

  beforeEach(() => {
    jest.clearAllMocks();
    windowPath = '';
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        AuthService,
        { provide: API_URL, useValue: API },
        { provide: Location, useValue: { path: () => windowPath } },
        { provide: Router, useValue: { navigate: jest.fn() } },
        { provide: NotificationService, useValue: { showSuccess: jest.fn(), showError: jest.fn(), showWarning: jest.fn() } },
        { provide: WebSocketService, useValue: webSocket },
        { provide: ErrorHandlerService, useValue: { handleError: jest.fn() } },
      ],
    });
    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  const expectSession = () => httpMock.expectOne(`${API}/auth/session`);

  describe('a visitor who has never signed in', () => {
    it('costs exactly one request, and it succeeds', () => {
      const seen: boolean[] = [];
      service.resolveSession().subscribe((v) => seen.push(v));

      expectSession().flush({ authenticated: false, user: null, refreshable: false });

      expect(seen).toEqual([false]);
      expect(service.authStatus()).toBe(AuthStatus.unauthenticated);
      // The point of the whole exercise: no refresh is attempted, so nothing 400s or 403s.
      httpMock.expectNone(`${API}/auth/refresh`);
    });
  });

  describe('a returning visitor whose access token has expired', () => {
    it('refreshes, because the server said it would work', () => {
      const seen: boolean[] = [];
      service.resolveSession().subscribe((v) => seen.push(v));

      expectSession().flush({ authenticated: false, user: null, refreshable: true });
      httpMock.expectOne(`${API}/auth/refresh`).flush({ user: { id: 'u1', email: 'a@b.c' } });

      expect(seen).toEqual([true]);
      expect(service.authStatus()).toBe(AuthStatus.authenticated);
      expect(service.currentUser()).toMatchObject({ id: 'u1' });
    });

    it('settles as signed out when that refresh is rejected after all', () => {
      const seen: boolean[] = [];
      service.resolveSession().subscribe((v) => seen.push(v));

      expectSession().flush({ authenticated: false, user: null, refreshable: true });
      httpMock
        .expectOne(`${API}/auth/refresh`)
        .flush({ message: 'revoked' }, { status: 401, statusText: 'Unauthorized' });

      expect(seen).toEqual([false]);
      expect(service.authStatus()).toBe(AuthStatus.unauthenticated);
    });
  });

  describe('a signed-in visitor', () => {
    it('is resolved by the session request alone', () => {
      service.resolveSession().subscribe();

      expectSession().flush({
        authenticated: true,
        user: { id: 'u1', email: 'a@b.c' },
        refreshable: false,
      });

      expect(service.isAuthenticated()).toBe(true);
      expect(webSocket.connect).toHaveBeenCalled();
      httpMock.expectNone(`${API}/auth/refresh`);
    });
  });

  describe('asked repeatedly', () => {
    it('resolves once, however many callers ask — the guards are why', () => {
      const seen: boolean[] = [];
      // The app initializer, then two `canActivateChild` evaluations on the same navigation.
      service.resolveSession().subscribe((v) => seen.push(v));
      service.resolveSession().subscribe((v) => seen.push(v));

      // expectOne() fails outright if the request was issued twice.
      expectSession().flush({ authenticated: false, user: null, refreshable: false });

      service.resolveSession().subscribe((v) => seen.push(v));

      expect(seen).toEqual([false, false, false]);
    });

    it('replays the answer to a caller that arrives after it settled', () => {
      service.resolveSession().subscribe();
      expectSession().flush({
        authenticated: true,
        user: { id: 'u1', email: 'a@b.c' },
        refreshable: false,
      });

      let late: boolean | undefined;
      service.resolveSession().subscribe((v) => (late = v));

      expect(late).toBe(true);
    });

    it('re-reads on demand, for the screens that change the principal', () => {
      service.resolveSession().subscribe();
      expectSession().flush({ authenticated: false, user: null, refreshable: false });

      service.reloadSession().subscribe();
      expectSession().flush({
        authenticated: true,
        user: { id: 'u1', email: 'a@b.c' },
        refreshable: false,
      });

      expect(service.isAuthenticated()).toBe(true);
    });
  });

  describe('after signing out', () => {
    it('answers signed-out with no further request', () => {
      service.resolveSession().subscribe();
      expectSession().flush({
        authenticated: true,
        user: { id: 'u1', email: 'a@b.c' },
        refreshable: false,
      });

      service.logout(false);

      let seen: boolean | undefined;
      service.resolveSession().subscribe((v) => (seen = v));

      expect(seen).toBe(false);
      expect(service.authStatus()).toBe(AuthStatus.unauthenticated);
    });
  });

  describe('when the API itself is failing', () => {
    it('routes as signed out but stays willing to try again', () => {
      // Distinct from "signed out": we did not learn the answer, we failed to ask. Pinning the
      // app to the login screen over one bad response would be the wrong trade.
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      jest.useFakeTimers();
      try {
        let seen: boolean | undefined;
        service.resolveSession().subscribe((v) => (seen = v));
        expectSession().flush({}, { status: 503, statusText: 'Service Unavailable' });

        expect(seen).toBe(false);

        // Not at once: every guard asking again in the same instant is what kept a failing API
        // under load (QA C-02). The answer is kept for a few seconds, then asked again.
        service.resolveSession().subscribe();
        httpMock.expectNone(`${API}/auth/session`);

        jest.advanceTimersByTime(5_000);
        service.resolveSession().subscribe();
        expectSession().flush({ authenticated: false, user: null, refreshable: false });
      } finally {
        jest.useRealTimers();
      }
    });
  });

  /**
   * The session describes the company of the window that asks (`ActiveCompanyResolver` on the
   * server). Two windows in two companies share one session, so the question carries the company.
   */
  describe('the company of the window', () => {
    const COMPANY = 'X-Virtex-Organization';

    it('the bootstrap names the company in the address bar: the router has not navigated yet', () => {
      windowPath = '/e/cliente-b/invoices?status=overdue';
      service.resolveSession().subscribe();

      const request = expectSession();
      expect(request.request.headers.get(COMPANY)).toBe('cliente-b');
      request.flush({ authenticated: false, user: null, refreshable: false });
    });

    it('so does the renewal at bootstrap, or the first answer would describe the token company', () => {
      windowPath = '/e/cliente-b/overview';
      service.resolveSession().subscribe();

      expectSession().flush({ authenticated: false, user: null, refreshable: true });
      const refresh = httpMock.expectOne(`${API}/auth/refresh`);
      expect(refresh.request.headers.get(COMPANY)).toBe('cliente-b');
      refresh.flush({ user: { id: 'u1', email: 'a@b.c' } });
    });

    it('a page outside any company names none', () => {
      windowPath = '/es/auth/login';
      service.resolveSession().subscribe();

      const request = expectSession();
      expect(request.request.headers.has(COMPANY)).toBe(false);
      request.flush({ authenticated: false, user: null, refreshable: false });
    });
  });

  /**
   * `adoptOrganization`: the window enters another of the person's companies, and the session
   * must describe it before the page opens. Its permissions, products, plan, availability and
   * calendar are that company's.
   */
  describe('entering another company', () => {
    const COMPANY = 'X-Virtex-Organization';
    const ORG_A = { id: 'org-a', legalName: 'Cliente A', slug: 'cliente-a', modules: ['contabilidad'] };
    const ORG_B = { id: 'org-b', legalName: 'Cliente B', slug: 'cliente-b', modules: ['ventas'] };
    const userIn = (organization: typeof ORG_A) => ({
      id: 'u1',
      email: 'a@b.c',
      organization,
      organizations: [ORG_A, ORG_B],
    });

    let activity: ActivityTrackerService;
    let outcome: OrganizationAdoption | undefined;

    /** Signed in, in company A, with the bootstrap's own side effects cleared. */
    const signedInAtA = () => {
      windowPath = '/e/cliente-a/overview';
      service.resolveSession().subscribe();
      expectSession().flush({ authenticated: true, user: userIn(ORG_A), refreshable: false });
      activity = TestBed.inject(ActivityTrackerService);
      jest.spyOn(activity, 'touch');
      jest.spyOn(activity, 'broadcast');
      jest.clearAllMocks();
      outcome = undefined;
    };

    const enterB = () => service.adoptOrganization('cliente-b').subscribe((v) => (outcome = v));

    it('adopts it: the session describes B, with B\'s modules', () => {
      signedInAtA();
      enterB();

      const request = expectSession();
      // Named explicitly: while the navigation runs, the address is still the company it leaves.
      expect(request.request.headers.get(COMPANY)).toBe('cliente-b');
      request.flush({ authenticated: true, user: userIn(ORG_B), refreshable: false });

      expect(outcome).toBe('adopted');
      expect(service.currentUser()?.organization?.slug).toBe('cliente-b');
      expect(service.hasModule('ventas')).toBe(true);
      expect(service.hasModule('contabilidad')).toBe(false);
    });

    it('is the same session: the socket is not reopened and nothing counts as activity', () => {
      signedInAtA();
      enterB();
      expectSession().flush({ authenticated: true, user: userIn(ORG_B), refreshable: false });

      expect(webSocket.connect).not.toHaveBeenCalled();
      expect(activity.touch).not.toHaveBeenCalled();
      expect(activity.broadcast).not.toHaveBeenCalled();
    });

    it('is refused when the server answers for another company, which the session then describes', () => {
      signedInAtA();
      enterB();
      expectSession().flush({ authenticated: true, user: userIn(ORG_A), refreshable: false });

      expect(outcome).toBe('refused');
      expect(service.currentUser()?.organization?.slug).toBe('cliente-a');
      expect(service.isAuthenticated()).toBe(true);
    });

    it('renews an access token that lapsed, for the company entered', () => {
      signedInAtA();
      enterB();
      expectSession().flush({ authenticated: false, user: null, refreshable: true });

      const refresh = httpMock.expectOne(`${API}/auth/refresh`);
      expect(refresh.request.headers.get(COMPANY)).toBe('cliente-b');
      refresh.flush({ user: userIn(ORG_B) });

      expect(outcome).toBe('adopted');
      expect(service.currentUser()?.organization?.slug).toBe('cliente-b');
    });

    it('a renewal refused with 401 ends the session, here and in the other windows, and says why', () => {
      signedInAtA();
      enterB();
      expectSession().flush({ authenticated: false, user: null, refreshable: true });
      httpMock
        .expectOne(`${API}/auth/refresh`)
        .flush({ message: 'revoked' }, { status: 401, statusText: 'Unauthorized' });

      expect(outcome).toBe('signed-out');
      expect(service.authStatus()).toBe(AuthStatus.unauthenticated);
      expect(activity.broadcast).toHaveBeenCalledWith({ type: 'signed-out', reason: 'expired' });
      expect(service.consumeSignOutReason()).toBe('expired');
    });

    it('a session that no longer exists ends the same way, without trying a renewal', () => {
      signedInAtA();
      enterB();
      expectSession().flush({ authenticated: false, user: null, refreshable: false });

      expect(outcome).toBe('signed-out');
      httpMock.expectNone(`${API}/auth/refresh`);
      expect(service.isAuthenticated()).toBe(false);
      expect(service.consumeSignOutReason()).toBe('expired');
    });

    it('an API that does not answer changes nothing: the window keeps company A', () => {
      signedInAtA();
      enterB();
      expectSession().error(new ProgressEvent('error'));

      expect(outcome).toBe('failed');
      expect(service.isAuthenticated()).toBe(true);
      expect(service.currentUser()?.organization?.slug).toBe('cliente-a');
      expect(activity.broadcast).not.toHaveBeenCalled();
    });

    it.each([
      [503, 'Service Unavailable'],
      [429, 'Too Many Requests'],
    ])('a renewal that fails with %s says nothing about the session, and changes nothing', (status, statusText) => {
      signedInAtA();
      enterB();
      expectSession().flush({ authenticated: false, user: null, refreshable: true });
      httpMock.expectOne(`${API}/auth/refresh`).flush({}, { status, statusText });

      expect(outcome).toBe('failed');
      expect(service.isAuthenticated()).toBe(true);
      expect(service.currentUser()?.organization?.slug).toBe('cliente-a');
      expect(service.consumeSignOutReason()).toBeNull();
    });
  });
});
