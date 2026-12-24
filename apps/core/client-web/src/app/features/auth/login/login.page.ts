import { Component, OnInit, inject, signal, ViewChild } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterModule, ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../core/services/auth';
import { DesktopWindowService } from '../../../core/windows/desktop-window.service';
import { DesktopHandoffService } from '../../../core/windows/desktop-handoff.service';
import { LanguageService } from '../../../core/services/language';
import { CountryService } from '../../../core/services/country.service';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { RecaptchaV3Module, ReCaptchaV3Service } from 'ng-recaptcha-19';
import { recaptchaToken$ } from '../../../core/auth/recaptcha-token';
import { ReturnUrlService } from '../../../core/auth/return-url';
import { LucideAngularModule, Mail, Lock, User, ArrowRight, AlertCircle, CheckCircle, ShieldCheck, Camera, Briefcase, Users, Globe, Rocket, Check, ArrowLeft, Info } from 'lucide-angular';

// Shared Components
import { AuthInputComponent } from '../components/auth-input/auth-input.component';
import { AuthButtonComponent } from '../components/auth-button/auth-button.component';
import { SocialAuthButtonsComponent } from '../components/social-auth-buttons/social-auth-buttons.component';
import { PasskeyButtonComponent } from '../components/passkey-button/passkey-button.component';
import { OtpComponent } from '../../../shared/components/otp/otp.component';
import { BrandLogo } from '../../../shared/components/brand-logo/brand-logo';
import { AppError, ErrorHandlerService, retryAfterOf } from '../../../core/services/error-handler.service';
import { relativeWait } from '../../../shared/utils/relative-wait';
import { HttpErrorResponse } from '@angular/common/http';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxDialogComponent } from '../../../shared/components/dialog';

/** The reasons a session can end by itself, and what the sign-in page says about each. */
const SIGN_OUT_NOTICE: Record<string, string | undefined> = {
  expired: 'login.notice.session_expired',
  idle: 'login.notice.signed_out_idle',
  unverified: 'login.notice.session_unverified',
};

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
    VxDialogComponent,
    CommonModule,
    ReactiveFormsModule,
    RouterModule,
    TranslateModule,
    RecaptchaV3Module,
    LucideAngularModule,
    AuthInputComponent,
    AuthButtonComponent,
    SocialAuthButtonsComponent,
    PasskeyButtonComponent,
    OtpComponent,
    BrandLogo,
    ...VX_FORM_A11Y,
  ],
  providers: [ReCaptchaV3Service],
  templateUrl: './login.page.html',
  styleUrls: ['./login.page.scss']
})
export class LoginPage implements OnInit {
  // Services
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private recaptchaV3Service = inject(ReCaptchaV3Service);
  private translate = inject(TranslateService);
  private errors = inject(ErrorHandlerService);
  private returnUrl = inject(ReturnUrlService);

  public languageService = inject(LanguageService);
  public countryService = inject(CountryService);

  /**
   * Electron has no platform authenticator, so a passkey ceremony cannot run inside the desktop
   * shell. Rather than hide the option, the desktop delegates it to the system browser (which has
   * full passkey support) and polls for the result — see `DesktopHandoffService`. In a browser the
   * passkey button runs the ceremony directly.
   */
  private readonly desktop = inject(DesktopWindowService);
  protected readonly isDesktop = this.desktop.isDesktop;
  protected readonly handoff = inject(DesktopHandoffService);

  // Icons
  readonly icons = {
    Mail,
    Lock,
    User,
    ArrowRight,
    AlertCircle,
    CheckCircle,
    ShieldCheck,
    Camera,
    Briefcase,
    Users,
    Globe,
    Rocket,
    Check,
    Info,
    ArrowLeft
  };

  // State
  loginForm!: FormGroup;
  otpCodeControl = this.fb.control('', [Validators.required, Validators.minLength(6)]);

  /**
   * The error banner: a catalogue key and the values it interpolates.
   *
   * A key and not a sentence, so the banner follows a language switch; with its params, because
   * two of the messages it shows only help if they say HOW LONG — a locked account and a rate
   * limit (QA C-09, M-14).
   */
  errorMessage = signal<{ key: string; params?: Record<string, unknown> } | null>(null);

  /**
   * Why the previous session ended, when it ended on its own.
   *
   * Separate from `errorMessage` because it is not an error: nothing was typed wrong and nothing
   * failed that the user can retry differently. A red alert would tell them they had done
   * something, which is the opposite of what happened. Being returned here with NOTHING said is
   * what the two are both better than — that is indistinguishable from having clicked the wrong
   * thing, and leaves the reader wondering whether their work was saved.
   */
  readonly notice = signal<string | null>(null);
  isLoggingIn = signal(false);
  // H-03 FIX: show2faInput driven by server response; no tempToken stored in JS memory.
  // The pending session ID lives only in the httpOnly cookie set by the server.
  show2faInput = signal(false);

  // Enterprise SSO (Home Realm Discovery) state.
  showSsoInput = signal(false);
  ssoChecking = signal(false);
  ssoMessage = signal<string | null>(null);
  ssoEmailControl = this.fb.control('', [Validators.required, Validators.email]);

  @ViewChild(OtpComponent) otpComponent!: OtpComponent;

  ngOnInit() {
    this.countryService.detectAndSetCountry();

    // Social / SSO callbacks redirect back here with ?error=<code> on failure.
    // A session that ENDED on its own arrives with ?reason=<expired|idle> instead.
    this.route.queryParamMap.subscribe(params => {
      const error = params.get('error');
      if (error) {
        this.errorMessage.set({ key: this.mapSocialErrorCode(error) });
      }
      this.notice.set(SIGN_OUT_NOTICE[params.get('reason') ?? ''] ?? null);
      // A federated sign-in (Google, Microsoft, the company IdP) succeeded, and the account's own
      // second factor is still owed: the server opened the pending session and sent us here.
      if (params.get('step') === '2fa') {
        this.show2faInput.set(true);
      }
      // The page someone was trying to open when they were sent here. The guard already
      // remembered it; a link that points straight at this page with a destination (an e-mail, a
      // shared link) is remembered here. Sanitized either way — see `ReturnUrlService`.
      const destination = params.get('returnUrl');
      if (destination) this.returnUrl.remember(destination);
    });

    this.loginForm = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required]],
      // Unticked by default. Ticking it keeps the session for a month on this device, through
      // browser restarts and without an inactivity sign-out — a choice the person makes for a
      // device they trust, not one made for them on a computer that may be shared.
      rememberMe: [false],
    });
  }

  getErrorMessage(controlName: string): string {
    const control = this.loginForm.get(controlName);
    if (control?.touched && control?.errors) {
      let key = '';
      if (control.errors['required']) {
        key = controlName === 'email' ? 'login.errors.email_required' : 'login.errors.password_required';
      } else if (control.errors['email']) {
        key = 'login.errors.email_invalid';
      }

      if (key) {
        return this.translate.instant(key);
      }
    }
    return '';
  }

  socialLogin(provider: string) {
    if (provider === 'sso') {
      // Open the Home Realm Discovery panel; prefill with the email already typed, if any.
      this.ssoMessage.set(null);
      const typedEmail = this.loginForm?.get('email')?.value;
      if (typedEmail) {
        this.ssoEmailControl.setValue(typedEmail);
      }
      this.showSsoInput.set(true);
      return;
    }
    const apiUrl = `${window.location.origin}/api/v1/auth`;
    window.location.href = `${apiUrl}/${provider}`;
  }

  /** Resolve the org SSO connection for the entered email and redirect to its IdP. */
  startSso(): void {
    this.ssoEmailControl.markAsTouched();
    if (this.ssoEmailControl.invalid) return;

    this.ssoChecking.set(true);
    this.ssoMessage.set(null);

    this.authService.discoverSso(this.ssoEmailControl.value!).subscribe({
      next: (res) => {
        this.ssoChecking.set(false);
        if (res.ssoAvailable && res.startUrl) {
          // startUrl is a server-relative path; resolve against the current origin.
          window.location.href = res.startUrl.startsWith('http')
            ? res.startUrl
            : `${window.location.origin}${res.startUrl}`;
        } else {
          this.ssoMessage.set('login.sso.not_found');
        }
      },
      error: () => {
        this.ssoChecking.set(false);
        this.ssoMessage.set('login.sso.not_found');
      },
    });
  }

  cancelSso(): void {
    this.showSsoInput.set(false);
    this.ssoMessage.set(null);
  }

  /** Map a backend social/SSO error code to a translation key shown in the error banner. */
  private mapSocialErrorCode(code: string): string {
    switch (code) {
      case 'account_exists':
        return 'login.errors.social_account_exists';
      case 'email_not_verified':
        return 'login.errors.social_email_not_verified';
      case 'account_inactive':
        return 'errors.auth_account_locked';
      case 'provider_unavailable':
      case 'sso_unavailable':
        return 'login.errors.social_unavailable';
      default:
        return 'login.errors.social_failed';
    }
  }

  onLoginWithPasskey(): void {
    // Desktop: the ceremony can't run in Electron — hand off to the system browser and poll.
    if (this.isDesktop()) {
      this.errorMessage.set(null);
      void this.handoff.signInWithBrowser();
      return;
    }

    const email = this.loginForm.get('email')?.value;
    this.isLoggingIn.set(true);
    this.errorMessage.set(null);

    this.authService.loginWithPasskey(email || undefined)
      .then((user) => {
        if (user) {
          this.handleSuccess(user);
        }
        this.isLoggingIn.set(false);
      })
      .catch((err) => {
        // H14/H-10 FIX: Never log full error objects in production; they may contain
        // request URLs, response bodies, or auth-flow details (OWASP Logging Cheat
        // Sheet; CWE-532). Only log in development with minimal context.
        if (!environment.production) {
          console.warn('Passkey login failed', { status: (err as any)?.status });
        }
        this.errorMessage.set({ key: 'login.errors.passkey_error' });
        this.isLoggingIn.set(false);
      });
  }

  onSubmit(): void {
    this.loginForm.markAllAsTouched();
    if (this.loginForm.invalid) return;

    this.isLoggingIn.set(true);
    this.errorMessage.set(null);

    recaptchaToken$(this.recaptchaV3Service, 'login').subscribe({
      next: (token) => {
        const { email, password, rememberMe } = this.loginForm.getRawValue();

        this.authService.login({ email, password, recaptchaToken: token, rememberMe }).subscribe({
          next: (response: any) => {
            if (response && response.require2fa) {
              // H-03 FIX: No tempToken to store — pending session cookie was set by server.
              this.show2faInput.set(true);
              this.isLoggingIn.set(false);
            } else {
              this.handleSuccess(response);
            }
          },
          error: (err) => {
            this.handleError(err);
            this.isLoggingIn.set(false);
          }
        });
      },
      error: () => {
        this.errorMessage.set({ key: 'errors.internal' });
        this.isLoggingIn.set(false);
      }
    });
  }

  /**
   * Cierra el segundo factor y devuelve al usuario al formulario intacto.
   *
   * Limpia además el mensaje de error: si llegó por un código equivocado, ese
   * texto no describe el estado del formulario de credenciales al que se
   * vuelve, y dejarlo puesto hace pensar que las credenciales fallaron.
   */
  closeTwoFactor(): void {
    this.show2faInput.set(false);
    this.errorMessage.set(null);
  }

  verify2fa(): void {
    if (this.otpCodeControl.invalid) return;
    this.onOtpVerify(this.otpCodeControl.value!);
  }

  onOtpVerify(code: string): void {
    this.isLoggingIn.set(true);
    this.errorMessage.set(null);

    // H-03 FIX: Only the code is sent — server reads pendingId from the httpOnly cookie.
    this.authService.verify2fa(code).subscribe({
      next: (user) => {
        this.handleSuccess(user);
      },
      error: (err) => {
        this.errorMessage.set({ key: 'errors.auth_two_factor_invalid' });
        this.isLoggingIn.set(false);
        if (this.otpComponent) {
             // We can use the translation service here if needed, or pass the key.
             // But handleError expects string.
             this.translate.get('errors.auth_two_factor_invalid').subscribe(res => {
                  this.otpComponent.handleError(res);
             });
        }
      }
    });
  }

  /**
   * The language is NOT applied here.
   *
   * `AuthService.applyAuthenticated` is the one funnel every path into a signed-in state goes
   * through — bootstrap, refresh, login, 2FA, invitation, impersonation — and it applies the
   * account's language and the tenant's locale context there. Doing it again here would mean two
   * places that have to agree, and the five paths that do NOT come through this method would
   * still be missing it.
   */
  private handleSuccess(user: unknown): void {
    void user;
    // Every way of signing in that stays on this page —password, second factor, passkey— ends
    // here, so this is where the link the person opened is honoured. The methods that leave the
    // app (Google, SSO) come back to the home page, where `authGuard` does the same.
    void this.router.navigateByUrl(this.returnUrl.consume() ?? '/overview');
    this.isLoggingIn.set(false);
  }

  /**
   * Show what actually went wrong.
   *
   * This used to map the HTTP STATUS to a key of its own — 401 to "incorrect credentials", 403 to
   * "account locked", everything else to a server error — and in doing so threw away the `code` the
   * API sends. The server distinguishes an inactive account, a blocked account, a device change and
   * a two-factor challenge; all of them arrive as 401 or 403, and all of them were reported as
   * "Las credenciales no son correctas". A reader whose account was deactivated was told their
   * password was wrong.
   *
   * `ErrorHandlerService` resolves the code the server actually sent, using the same order as every
   * other screen. A key is stored rather than a sentence so the message follows a language switch.
   */
  private handleError(err: unknown): void {
    const response = err as HttpErrorResponse | AppError;
    if (!environment.production) {
      console.warn('Login failed', { status: response?.status });
    }
    const described = this.errors.describe(response);
    const wait = described.retryAfterSeconds ?? retryAfterOf(response);
    const when = wait ? relativeWait(wait, this.languageService.currentLocale()) : null;

    // The right password on a locked account: say it is locked, for how long, and that a link to
    // unlock it is in the inbox (QA C-09). A wrong password still gets the generic sentence — the
    // server never sends this code for one.
    if (described.code === 'AUTH_ACCOUNT_TEMPORARILY_LOCKED') {
      this.errorMessage.set(
        when
          ? { key: 'login.errors.account_locked', params: { when } }
          : { key: described.messageKey, params: described.params },
      );
      return;
    }

    // Rate-limited: "too many attempts" alone leaves the reader retrying into the same wall.
    if (described.status === 429 && when) {
      this.errorMessage.set({ key: 'login.errors.too_many_attempts_wait', params: { when } });
      return;
    }

    this.errorMessage.set({ key: described.messageKey, params: described.params });
  }
}
