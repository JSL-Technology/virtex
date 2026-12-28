import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs/operators';
import { ArrowLeft, CreditCard, LayoutGrid, type LucideIconData, LucideAngularModule, Mail, ShieldAlert, Sparkles } from 'lucide-angular';
import { isPlatformModule, isSaasFeatureKey, planFeatureLabelKey, type PlatformModule, type SaasFeatureKey } from '@virtex/shared/types';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { environment } from '../../../environments/environment';
import { NoticeShellComponent } from '../../shared/components/gestures';
import { DialogService } from '../../core/services/dialog.service';
import { NotificationService } from '../../core/services/notification';
import { AuthService } from '../../core/services/auth';
import { resolveRoute } from '../../core/modules/module-registry';
import { ActiveOrganizationService } from '../../core/tenancy/active-organization.service';
import { pathWithoutOrganization } from '../../core/tenancy/organization-url';

interface Refusal {
  icon: LucideIconData;
  tone: 'info' | 'danger';
  titleKey: string;
  bodyKey: string;
  /** Who to turn to, when the person cannot settle it here. */
  askKey: string | null;
  /** The way to the plans or products, for whoever may see them. */
  plansKey: string | null;
  requestable: boolean;
}

/**
 * Why a screen did not open, and what to do about it.
 *
 * Three different answers:
 * - A missing **permission** is the person's: they ask an administrator for access, which reaches
 *   every administrator of the company as a notification.
 * - A screen no **product** of the company runs on is the company's: it works under Retail and the
 *   screen is payroll. No role grants it, so the page says so and leads whoever manages the
 *   subscription to its products.
 * - A feature the company's **plan** does not include is the company's too: the page says it is not
 *   in the plan and leads to the plans (IA-02).
 *
 * It used to answer every refusal as a missing permission, and the screen behind a plan answered
 * 403 on opening.
 */
@Component({
  selector: 'app-unauthorized-page',
  standalone: true,
  imports: [LucideAngularModule, NoticeShellComponent, RouterLink, TranslateModule],
  templateUrl: './unauthorized.page.html',
  styleUrls: ['./unauthorized.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UnauthorizedPage {
  protected readonly MailIcon = Mail;
  protected readonly BackIcon = ArrowLeft;
  protected readonly BillingIcon = CreditCard;

  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(DialogService);
  private readonly notifications = inject(NotificationService);
  private readonly auth = inject(AuthService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly translate = inject(TranslateService);

  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });

  /** The address that was refused, as the person typed or followed it. */
  readonly attemptedUrl = computed(() => this.query().get('url'));

  /**
   * The screen's name, as the menu says it. An address is ours, not the reader's: the page printed
   * `/e/…/payroll/runs` and «403 Forbidden», and so did the notice the administrator got.
   */
  protected readonly screenKey = computed(() => {
    const url = this.attemptedUrl();
    return (url && resolveRoute(pathWithoutOrganization(url))?.entry.route.titleKey) || null;
  });

  /** The plan feature the screen needs, when that — not a permission — is why it did not open. */
  readonly feature = computed<SaasFeatureKey | null>(() => {
    const value = this.query().get('feature');
    return isSaasFeatureKey(value) ? value : null;
  });
  readonly featureLabelKey = computed(() => {
    const feature = this.feature();
    return feature ? planFeatureLabelKey(feature) : null;
  });

  /** The platform module the screen belongs to, when no product of the company runs on it. */
  readonly module = computed<PlatformModule | null>(() => {
    const value = this.query().get('module');
    return isPlatformModule(value) ? value : null;
  });

  /** Whoever may see the subscription is shown the plans; anyone else, who to ask. */
  readonly canSeePlans = computed(() => this.auth.hasPermissions(['billing:view']));

  /** What is said, and what is offered, for the reason it did not open. */
  protected readonly refusal = computed<Refusal>(() => {
    const reason = this.module() ? 'product' : this.feature() ? 'plan' : null;
    if (!reason)
      return {
        icon: ShieldAlert,
        tone: 'danger',
        titleKey: 'unauthorized.access_denied',
        bodyKey: this.screenKey() ? 'unauthorized.screen_refused' : 'unauthorized.refused',
        askKey: 'unauthorized.ask_for_it',
        plansKey: null,
        requestable: true,
      };
    const plans = this.canSeePlans();
    // Not in the company's products or plan: no role grants it, so there is no access to ask for.
    return reason === 'product'
      ? {
          icon: LayoutGrid,
          tone: 'info',
          titleKey: 'saas.product_required.title',
          bodyKey: 'saas.product_required.body',
          askKey: plans ? null : 'saas.product_required.ask_admin',
          plansKey: plans ? 'saas.product_required.see_products' : null,
          requestable: false,
        }
      : {
          icon: Sparkles,
          tone: 'info',
          titleKey: 'saas.plan_required.title',
          bodyKey: 'saas.plan_required.body',
          askKey: plans ? null : 'saas.plan_required.ask_admin',
          plansKey: plans ? 'saas.plan_required.see_plans' : null,
          requestable: false,
        };
  });

  /** The company's home, with its prefix: the page sits outside the company's routes. */
  readonly home = computed(() => this.organization.urlFor('/overview'));

  readonly requesting = signal(false);
  readonly requested = signal(false);

  /**
   * Ask this tenant's administrators for access to the screen that was refused (QA M-09).
   *
   * This was a `mailto:` with no recipient: without a mail client it did nothing, and with one it
   * left the reader to work out who their administrator was. The request now reaches every
   * active administrator of the tenant as a notification naming the person, the screen and the
   * reason, and the reader is told how many received it.
   */
  async requestAccess(): Promise<void> {
    const reason = await this.dialog.prompt({
      title: 'unauthorized.request_reason_title',
      message: 'unauthorized.request_reason_message',
      placeholder: 'unauthorized.request_reason_placeholder',
      confirmText: 'unauthorized.request_send',
    });
    if (reason === null) return;
    const path = this.attemptedUrl() || '/';
    const screen = this.screenKey();
    this.requesting.set(true);
    this.http
      .post<{ notified: number }>(`${environment.apiUrl}/notifications/access-request`, {
        path: path.startsWith('/') ? path : `/${path}`,
        ...(screen ? { screen: this.translate.instant(screen) } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      })
      .pipe(map((response) => response.notified))
      .subscribe({
        next: (notified) => {
          this.requesting.set(false);
          this.requested.set(true);
          this.notifications.showSuccess('unauthorized.request_sent', { count: notified });
        },
        error: (error: unknown) => {
          this.requesting.set(false);
          this.notifications.showHttpError(error, 'unauthorized.request_failed');
        },
      });
  }
}
