import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateModule } from '@virteex/shared/ui-i18n';
import { AuthService } from '../../../core/services/auth';
import { LanguageService } from '../../../core/services/language';
import { AuthLayoutComponent } from '../components/auth-layout/auth-layout.component';

type ConsentState = 'loading' | 'consent' | 'approving' | 'done' | 'denied' | 'expired' | 'error' | 'invalid';

/**
 * The browser side of the desktop passkey handoff (see `DesktopHandoffService` and the server's
 * `DesktopAuthService`). The desktop opens this page in the system browser; here the signed-in user
 * confirms the code shown on their desktop and authorises it. Approval is the ONLY point a user is
 * bound to a handoff, and it is explicit — which is what defeats the device-code phishing attack.
 */
@Component({
  selector: 'app-desktop-auth-page',
  standalone: true,
  imports: [TranslateModule, AuthLayoutComponent],
  templateUrl: './desktop-auth.page.html',
  styleUrls: ['./desktop-auth.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DesktopAuthPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<ConsentState>('loading');
  protected readonly userCode = signal<string | null>(null);
  protected readonly email = this.auth.currentUser;

  private handoffId: string | null = null;

  ngOnInit(): void {
    this.handoffId = this.route.snapshot.queryParamMap.get('h');
    if (!this.handoffId) {
      this.state.set('invalid');
      return;
    }

    // Must be signed in to authorise. If not, send the user to sign in (passkeys work in a browser)
    // and bring them straight back here to the consent step.
    if (!this.auth.isAuthenticated()) {
      const returnUrl = `/desktop-auth?h=${encodeURIComponent(this.handoffId)}`;
      void this.router.navigate(['/', this.language.currentLanguage(), 'auth', 'login'], { queryParams: { returnUrl } });
      return;
    }

    this.auth.desktopHandoffInfo(this.handoffId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (info) => {
          this.userCode.set(info.userCode);
          this.state.set(info.status === 'approved' ? 'done' : 'consent');
        },
        error: () => this.state.set('expired'),
      });
  }

  approve(): void {
    if (!this.handoffId) return;
    this.state.set('approving');
    this.auth.approveDesktopHandoff(this.handoffId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.state.set('done'),
        error: () => this.state.set('error'),
      });
  }

  deny(): void {
    this.state.set('denied');
  }
}
