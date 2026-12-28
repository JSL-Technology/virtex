import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { ApplicationRef, ViewContainerRef, createComponent } from '@angular/core';
import { of } from 'rxjs';
import type { StepUpFactor } from '@virtex/shared/types';

import { StepUpScope, StepUpSubject, authorization } from './step-up-actions';
import { StepUpService } from './step-up.service';
import { PasswordConfirmModalComponent } from '../../shared/components/password-confirm-modal/password-confirm-modal.component';
import { environment } from '../../../environments/environment';

/**
 * The federated branch of step-up had no test, and that is precisely why it shipped broken:
 * the server answered `factor: 'sso'`, the client's union did not contain that value, and the
 * prompt fell through to a password field an SSO account cannot fill. Every assertion here
 * exists to make that specific class of drift fail loudly.
 */
describe('StepUpService', () => {
  let service: StepUpService;
  let http: HttpTestingController;
  let vcr: ViewContainerRef;
  let redirect: jest.SpyInstance;
  let currentPath: jest.SpyInstance;
  const api = `${environment.apiUrl}/auth`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [StepUpService, provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(StepUpService);
    http = TestBed.inject(HttpTestingController);

    // A real ViewContainerRef, so the modal is genuinely instantiated rather than mocked away.
    const appRef = TestBed.inject(ApplicationRef);
    const host = createComponent(PasswordConfirmModalComponent, {
      environmentInjector: appRef.injector,
    });
    vcr = host.injector.get(ViewContainerRef);
    sessionStorage.clear();

    // Leaving the page and reading it are the service's two seams onto `window.location`, which
    // jsdom does not let a test redefine. Intercepting them here is what makes the destination
    // of the federated redirect assertable.
    // Typed through the protected surface rather than `as never`: casting the subject to `never`
    // collapses the spy's own types too, so `mockImplementation` and `mockReturnValue` are then
    // assigning `any` to `never` — which is the typecheck error this file used to emit.
    const seams = service as unknown as {
      redirect(url: string): void;
      currentPath(): string;
    };
    redirect = jest.spyOn(seams, 'redirect').mockImplementation(() => undefined);
    currentPath = jest.spyOn(seams, 'currentPath').mockReturnValue('/settings/security');
  });

  afterEach(() => http.verify());

  /**
   * Answer the status probe, then the challenge, and hand back the modal the service created.
   *
   * `ViewContainerRef.get()` returns a `ViewRef`, which has no `instance`, so the component is
   * captured by intercepting `createComponent` and letting it through.
   */
  function openPrompt(
    subject: StepUpSubject,
    challenge: { factor: StepUpFactor; ssoStartPath?: string; idpName?: string },
    action = () => of('done'),
  ) {
    let instance!: PasswordConfirmModalComponent;
    let render!: () => void;
    const create = vcr.createComponent.bind(vcr);
    jest.spyOn(vcr, 'createComponent').mockImplementation(((component: never) => {
      const ref = create(component);
      instance = ref.instance as PasswordConfirmModalComponent;
      render = () => ref.changeDetectorRef.detectChanges();
      return ref;
    }) as never);

    const emitted: string[] = [];
    service.requireStepUp(subject, vcr, action).subscribe({
      next: (v) => emitted.push(v as string),
    });

    http.expectOne((r) => r.url === `${api}/step-up/status`).flush({ valid: false });
    http.expectOne(`${api}/step-up/challenge`).flush(challenge);

    return { emitted, render, get instance() { return instance; } };
  }

  it('runs the action immediately when a proof for the scope is already held', () => {
    const action = jest.fn(() => of('ran'));
    const seen: string[] = [];
    service.requireStepUp(authorization('resend_invitation', { person: 'QA- Ana' }), vcr, action).subscribe((v) => seen.push(v));

    const req = http.expectOne((r) => r.url === `${api}/step-up/status`);
    expect(req.request.params.get('scope')).toBe(StepUpScope.MANAGE_USERS);
    req.flush({ valid: true });

    expect(action).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['ran']);
    // No prompt, and crucially no second challenge round-trip.
    http.expectNone(`${api}/step-up/challenge`);
  });

  it('sends a federated account to its identity provider instead of asking for a password', () => {
    currentPath.mockReturnValue('/settings/billing?tab=plan' as never);

    const { instance } = openPrompt(authorization('open_billing_portal'), {
      factor: 'sso',
      ssoStartPath: '/auth/step-up/sso',
      idpName: 'Okta',
    });

    // The prompt must render as a hand-off, not as a credential form.
    expect(instance.factor).toBe('sso');
    expect(instance.isFederated).toBe(true);
    expect(instance.needsCredential).toBe(false);
    expect(instance.cannotStepUp).toBe(false);
    expect(instance.idpName).toBe('Okta');

    instance.onConfirm();

    expect(redirect).toHaveBeenCalledTimes(1);
    const target = new URL(redirect.mock.calls[0][0] as string, 'http://localhost');
    expect(target.pathname).toContain('/auth/step-up/sso');
    expect(target.searchParams.get('scope')).toBe(StepUpScope.MANAGE_PAYMENT);
    // The page the user was on travels with the request so the server can bring them back.
    expect(target.searchParams.get('returnTo')).toBe('/settings/billing?tab=plan');
    // And no credential was ever POSTed.
    http.expectNone(`${api}/step-up`);
  });

  it('keeps nothing about the step-up in the browser when it hands off to the provider', () => {
    // The server marks the return (`step_up=ok|failed`); the scope the user left to verify is not
    // stored anywhere a script on the page could read it back.
    const setItem = jest.spyOn(Storage.prototype, 'setItem');
    const { instance } = openPrompt(authorization('change_password'), { factor: 'sso' });
    instance.onConfirm();

    expect(redirect).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it('still collects a TOTP code when the account uses one', () => {
    const { emitted, instance } = openPrompt(authorization('disable_2fa'), { factor: 'otp' });

    expect(instance.needsCredential).toBe(true);
    instance.credential.set('123456');
    instance.onConfirm();

    const req = http.expectOne(`${api}/step-up`);
    expect(req.request.body).toEqual({ scope: StepUpScope.DISABLE_2FA, otpCode: '123456' });
    req.flush({ success: true });

    expect(emitted).toEqual(['done']);
  });

  it('still collects a password when the account has one', () => {
    const { emitted, instance } = openPrompt(authorization('change_email', { new_email: 'qa@example.test' }), { factor: 'password' });

    instance.credential.set('hunter2');
    instance.onConfirm();

    const req = http.expectOne(`${api}/step-up`);
    expect(req.request.body).toEqual({ scope: StepUpScope.CHANGE_EMAIL, password: 'hunter2' });
    req.flush({ success: true });

    expect(emitted).toEqual(['done']);
  });

  it('falls back to a password prompt when the challenge call fails', () => {
    let instance!: PasswordConfirmModalComponent;
    const create = vcr.createComponent.bind(vcr);
    jest.spyOn(vcr, 'createComponent').mockImplementation(((component: never) => {
      const ref = create(component);
      instance = ref.instance as PasswordConfirmModalComponent;
      return ref;
    }) as never);

    service.requireStepUp(authorization('resend_invitation', { person: 'QA- Ana' }), vcr, () => of('done')).subscribe();

    http.expectOne((r) => r.url === `${api}/step-up/status`).flush({ valid: false });
    http
      .expectOne(`${api}/step-up/challenge`)
      .flush('boom', { status: 500, statusText: 'Server Error' });

    expect(instance.factor).toBe('password');
  });

  it('treats a failed status probe as "not verified" rather than blocking the user', () => {
    const action = jest.fn(() => of('ran'));
    service.requireStepUp(authorization('revoke_other_sessions'), vcr, action).subscribe();

    http
      .expectOne((r) => r.url === `${api}/step-up/status`)
      .flush('nope', { status: 500, statusText: 'Server Error' });
    // It proceeds to the normal prompt instead of failing the action outright.
    http.expectOne(`${api}/step-up/challenge`).flush({ factor: 'password' });
    expect(action).not.toHaveBeenCalled();
  });

  describe('la ventana dice qué autorizas (V-37)', () => {
    const paid = authorization('pay_suppliers', { amount: 'RD$ 41,192.17', from_account: 'Caja general', supplier: 'QA- Suplidora' });
const shown = () =>
      [...document.querySelectorAll('.subject p, .subject dt, .subject dd')].map((part) => part.textContent?.trim()).join(' ');

    it('nombra la acción y sus datos antes de pedir la contraseña', () => {
      const prompt = openPrompt(paid, { factor: 'password' });
      prompt.render();

      expect(prompt.instance.subjects()).toEqual([paid]);
      expect(shown()).toBe(
        'auth.step_up.about_to auth.step_up.action.pay_suppliers ' +
          'auth.step_up.detail.amount RD$ 41,192.17 auth.step_up.detail.from_account Caja general ' +
          'auth.step_up.detail.supplier QA- Suplidora auth.step_up.valid_once',
      );
      // Whoever does not see the window hears it when the focus lands on the field.
      const field = document.getElementById('step-up-credential');
      expect(field?.getAttribute('aria-describedby')).toBe(document.querySelector('.subject')?.id);
      prompt.instance.onCancel();
    });

    it('si dos peticiones comparten la ventana, nombra las dos y ninguna dos veces', () => {
      const payslips = authorization('view_payslips', { period: 'QA- Nómina 1' });
      const inputs = authorization('view_payroll_inputs', { period: 'QA- Nómina 1' });
      const prompt = openPrompt(payslips, { factor: 'password' });
      for (const subject of [inputs, payslips]) {
        service.requireStepUp(subject, vcr, () => of('done')).subscribe();
        http.expectOne((r) => r.url === `${api}/step-up/status`).flush({ valid: false });
      }
      prompt.render();

      expect(prompt.instance.subjects()).toEqual([payslips, inputs]);
      // This proof covers other reads for a few minutes, and the window does not hide it.
      expect(shown()).toContain('auth.step_up.valid_for_a_while');
      prompt.instance.onCancel();
    });

    it('calla el dato que no se conoce, en vez de mostrar un hueco', () => {
      expect(authorization('pay_suppliers', { amount: 'RD$ 1.00', from_account: null, supplier: ' ' }).details).toEqual([
        { name: 'amount', value: 'RD$ 1.00' },
      ]);
    });
  });

  describe('requireStepUpWithPassword (QA R3-B07)', () => {
    it('uses the password the form already asked for, without a second prompt', () => {
      const create = jest.spyOn(vcr, 'createComponent');
      const emitted: string[] = [];
      service
        .requireStepUpWithPassword(authorization('change_password'), vcr, 'Actual-123!', () => of('changed'))
        .subscribe((v) => emitted.push(v));
      http.expectOne(`${api}/step-up/challenge`).flush({ factor: 'password' });
      const proof = http.expectOne(`${api}/step-up`);
      expect(proof.request.body).toEqual({ scope: StepUpScope.CHANGE_PASSWORD, password: 'Actual-123!' });
      proof.flush({ success: true });
      expect(emitted).toEqual(['changed']);
      expect(create).not.toHaveBeenCalled();
    });

    it('fails the action with the server error when that password is wrong', () => {
      const errors: unknown[] = [];
      const action = jest.fn(() => of('changed'));
      service
        .requireStepUpWithPassword(authorization('change_password'), vcr, 'mala', action)
        .subscribe({ error: (e) => errors.push(e) });
      http.expectOne(`${api}/step-up/challenge`).flush({ factor: 'password' });
      http
        .expectOne(`${api}/step-up`)
        .flush({ code: 'STEP_UP_INVALID_CREDENTIALS' }, { status: 400, statusText: 'Bad Request' });
      expect(action).not.toHaveBeenCalled();
      expect((errors[0] as { error: { code: string } }).error.code).toBe('STEP_UP_INVALID_CREDENTIALS');
    });
  });
});
