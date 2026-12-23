import { TestBed } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { SecuritySettingsComponent } from './security-settings.component';
import { AuthService } from '../../../../core/services/auth';
import { SecurityService } from '../../../../core/api/security.service';
import { StepUpSubject, authorization } from '../../../../core/services/step-up-actions';
import { StepUpService } from '../../../../core/services/step-up.service';
import { NotificationService } from '../../../../core/services/notification';
import { TranslateService } from '@ngx-translate/core';

/**
 * Registering a passkey must prove identity (step-up) BEFORE the WebAuthn ceremony.
 *
 * The server mints a registration challenge at `GET /webauthn/register/options` with a ~1 minute
 * TTL. When step-up was obtained reactively — the first `verify` 401'd, the interceptor showed the
 * password prompt, then replayed — the interactive prompt sat AFTER the ceremony, so the challenge
 * expired while the user typed and `verify` came back 400. Acquiring the proof first keeps
 * options → ceremony → verify back-to-back with a fresh challenge.
 */
describe('SecuritySettingsComponent · registerPasskey', () => {
  it('requests step-up for register_passkey BEFORE running the ceremony', async () => {
    const order: string[] = [];

    const authService = {
      registerPasskey: jest.fn(() => {
        order.push('ceremony');
        return Promise.resolve();
      }),
    };

    // Mirror the real service: the action runs only once the proof is in hand.
    const requireStepUp = jest.fn(
      (subject: StepUpSubject, _host: unknown, action: () => Observable<unknown>) => {
        order.push(`stepup:${subject.action}`);
        return action();
      },
    );

    TestBed.configureTestingModule({
      imports: [SecuritySettingsComponent],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: SecurityService, useValue: {} },
        { provide: StepUpService, useValue: { requireStepUp, defaultHost: null } },
        { provide: NotificationService, useValue: { showError: jest.fn(), showSuccess: jest.fn() } },
        { provide: TranslateService, useValue: { instant: (k: string) => k } },
      ],
    });
    // Keep the heavy template and its child components out of this unit test.
    TestBed.overrideComponent(SecuritySettingsComponent, { set: { template: '', imports: [] } });

    const fixture = TestBed.createComponent(SecuritySettingsComponent);
    await fixture.componentInstance.registerPasskey();

    expect(requireStepUp).toHaveBeenCalledWith(
      authorization('register_passkey'),
      expect.anything(),
      expect.any(Function),
    );
    expect(order).toEqual(['stepup:register_passkey', 'ceremony']);
  });
});
