import { SettingsShellService } from '../shell/settings-shell.service';
import { TranslateModule, FORMAT_PIPES, LocaleStore } from '@virtex/shared/ui-i18n';
import { translateOrLiteral, FormatService } from '@virtex/shared/ui-i18n';
import { Component, ChangeDetectionStrategy, inject, OnInit, signal, computed, ViewContainerRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { PlanLimitPipe } from '../../../shared/pipes/plan-limit.pipe';
import { LucideAngularModule, CreditCard, Download, CheckCircle, Info, Minus, Zap, ExternalLink, AlertTriangle } from 'lucide-angular';
import type { Observable } from 'rxjs';
import { BillingService, BillingOverview, BillingInvoice, UsageMetric } from '../../../core/services/billing';
import { Arrival } from '../../../core/navigation/arrival';
import { StepUpService } from '../../../core/services/step-up.service';
import { formatPlanPrice, minorUnitFactorFor } from '../../../core/models/plan.model';
import { LanguageService } from '../../../core/services/language';
import { TranslateService } from '@ngx-translate/core';
import { composeKey, SubscriptionStanding } from '@virtex/shared/types';
import { VxEmptyStateComponent, VxErrorStateComponent, VxSpinnerComponent } from '../../../shared/components/feedback';
import { VxBadgeComponent, type VxTone } from '../../../shared/components/badge';
import { VxPaymentCardComponent } from '../../../shared/components/payment-card';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { authorization } from '../../../core/services/step-up-actions';
import { refreshable } from '../../../core/http/reads/refreshable';

/** What the person went to do on the provider's page, and what we know of it. */
interface Outcome {
  readonly what: 'billing.checkout' | 'billing.plan_change';
  readonly state: 'confirming' | 'applied' | 'unconfirmed';
  readonly retry?: () => void;
}

@Component({
  selector: 'app-billing-page',
  standalone: true,
  imports: [NonePipe, CommonModule, LucideAngularModule, TranslateModule, VxSpinnerComponent, VxErrorStateComponent, VxEmptyStateComponent, VxBadgeComponent, VxPaymentCardComponent, PlanLimitPipe, ...FORMAT_PIPES],
  templateUrl: './billing.page.html',
  styleUrls: ['./billing.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillingPage implements OnInit {
  private billingService = inject(BillingService);
  private stepUpService = inject(StepUpService);
  private languageService = inject(LanguageService);
  private readonly format = inject(FormatService);
  private readonly translate = inject(TranslateService);
  private viewContainerRef = inject(ViewContainerRef);
  private readonly arrival = inject(Arrival);

  private readonly locale = inject(LocaleStore);

  protected readonly CreditCardIcon = CreditCard;
  protected readonly DownloadIcon = Download;
  protected readonly CheckCircleIcon = CheckCircle;
  protected readonly NotIncludedIcon = Minus;
  protected readonly InfoIcon = Info;
  protected readonly ZapIcon = Zap;
  protected readonly ExternalLinkIcon = ExternalLink;
  protected readonly AlertTriangleIcon = AlertTriangle;

  protected readonly usageMetricsRead = refreshable(() => this.billingService.getUsage());
  usageMetrics = computed<UsageMetric[]>(() => this.usageMetricsRead.value() ?? []);

  /** The plan, and what hangs from it: how much of it is used, and its invoices. All of the same plan. */
  protected readonly overviewRead = refreshable(() => this.billingService.getOverview(), { answered: (overview) => this.follow(overview) });
  readonly overview = computed<BillingOverview | null>(() => this.overviewRead.value() ?? null);
  protected readonly invoicesRead = refreshable(() => this.billingService.getInvoices());
  invoices = computed<BillingInvoice[]>(() => this.invoicesRead.value() ?? []);

  selectedPlan = signal<string | null>(null);
  isRedirecting = signal(false);
  isOpeningPortal = signal(false);
  checkoutError = signal<string | null>(null);
  /** How what the person did on the provider's page ended, as far as we know. Never said before knowing it. */
  protected readonly outcome = signal<Outcome | null>(null);

  availablePlans = this.billingService.plans;
  protected readonly plansRead = this.billingService.plansRead;

  /**
   * Whether the organization has a provider subscription in force. Only that one has a portal and a
   * card behind it; one the platform granted is changed by subscribing. It decides the WORDING —
   * «change» or «subscribe» — never the flow: the server picks the flow from the real subscription.
   */
  hasActiveSubscription = computed(() => {
    const sub = this.overview()?.subscription;
    return !!sub && sub.managedBy === 'provider' && SubscriptionStanding.IN_FORCE.has(sub.status);
  });

  /** The company this one is billed through; its plan, card and invoices are managed there. */
  billedThrough = computed(() => this.overview()?.billedThrough ?? null);

  currentPlanSlug = computed(() => this.overview()?.plan?.slug ?? null);

  /** The chosen plan's name, as the reader sees it on its card. */
  selectedPlanName = computed(() => {
    const plan = this.availablePlans().find(p => p.slug === this.selectedPlan());
    return plan ? translateOrLiteral(this.translate, plan.name) : '';
  });

  ngOnInit(): void {
    // The provider sends the browser back with `?session_id=…` after buying a subscription, and
    // with `?plan_change=confirmed` after changing the one in force.
    const { session_id: sessionId, plan_change: planChange } = this.arrival.take('session_id', 'plan_change');
    if (sessionId) this.confirm('billing.checkout', () => this.billingService.confirmCheckout(sessionId));
    else if (planChange === 'confirmed') this.confirm('billing.plan_change', () => this.billingService.reconcileSubscription());
    else this.overviewRead.load();
    this.billingService.loadPlans(this.locale.tenantContext()?.countryCode);
  }

  /**
   * Records what the person has just done on the provider's page, without waiting for its notice: in
   * development that notice never arrives, and in production a moment later.
   *
   * The screen said «Payment complete!» as soon as the browser came back, before asking, and kept
   * saying it when the answer was no (auditoría V-34). Coming back is not having paid.
   */
  private confirm(what: Outcome['what'], ask: () => Observable<BillingOverview | null>): void {
    this.outcome.set({ what, state: 'confirming' });
    ask().subscribe((overview) => {
      if (!overview) {
        this.outcome.set({ what, state: 'unconfirmed', retry: () => this.confirm(what, ask) });
        this.overviewRead.load();
        return;
      }
      this.outcome.set({ what, state: 'applied' });
      this.overviewRead.set(overview);
      this.follow(overview);
    });
  }

  /** The invoices are the paying company's: a company billed through its parent has none to list. */
  private follow(overview: BillingOverview): void {
    this.usageMetricsRead.load();
    if (overview.billedThrough) this.invoicesRead.clear();
    else this.invoicesRead.load();
  }

  /** Whether this person may change what the company pays (`billing:manage`); the rest is read. */
  protected readonly canEdit = inject(SettingsShellService, { optional: true })?.canEdit ?? signal(true);

  selectPlan(planSlug: string): void {
    if (planSlug === this.currentPlanSlug()) return;
    this.selectedPlan.set(planSlug);
    this.checkoutError.set(null);
  }

  /** Move to the selected plan. The server decides whether that changes a subscription or buys one. */
  confirmPlanChange(): void {
    const planSlug = this.selectedPlan();
    if (!planSlug) return;

    this.isRedirecting.set(true);
    this.checkoutError.set(null);

    this.stepUpService.requireStepUp(authorization('change_plan', { plan: this.availablePlans().find((plan) => plan.slug === planSlug)?.name }), this.viewContainerRef, () =>
      this.billingService.changePlan(planSlug),
    ).subscribe({
      next: (ok) => {
        if (!ok) {
          this.checkoutError.set(this.translate.instant('billing.checkout.start_failed'));
          this.isRedirecting.set(false);
        }
        // On success the browser is redirected away — no need to reset state.
      },
      error: (err) => {
        this.checkoutError.set(err?.message || this.translate.instant('errors.unexpected'));
        this.isRedirecting.set(false);
      }
    });
  }

  manageBilling(): void {
    this.isOpeningPortal.set(true);
    this.checkoutError.set(null);

    this.stepUpService.requireStepUp(authorization('open_billing_portal'), this.viewContainerRef, () => {
      return this.billingService.openBillingPortal();
    }).subscribe({
      next: (ok) => {
        if (!ok) {
          this.checkoutError.set(this.translate.instant('errors.open_billing_portal'));
          this.isOpeningPortal.set(false);
        }
      },
      error: (err) => {
        this.checkoutError.set(err?.message || this.translate.instant('errors.unexpected'));
        this.isOpeningPortal.set(false);
      }
    });
  }

  /**
   * Render an amount in the currency it is actually billed in.
   *
   * This used to divide by 100 and be prefixed with a hardcoded `$` in the template, which was
   * wrong twice over: wrong symbol for every non-dollar market, and wrong magnitude for CLP and
   * PYG, which have no minor unit at all.
   */
  formatPrice(amount: number | null | undefined, currency?: string, minorUnits?: number): string {
    return formatPlanPrice(
      {
        monthlyPrice: amount ?? 0,
        annualPrice: null,
        currency: currency ?? 'USD',
        minorUnits: minorUnits ?? 100,
      },
      // The REGIONAL locale, not the language. `'es'` alone formats as es-419, which is not what
      // a Mexican or an Argentine tenant reads: the group and decimal separators differ.
      this.languageService.currentLocale(),
    );
  }

  /**
   * An invoice is rendered in the currency Stripe issued it in, which is authoritative and may
   * differ from the tenant's current plan currency for historical invoices.
   */
  formatInvoiceAmount(invoice: BillingInvoice): string {
    const currency = (invoice.currency || 'usd').toUpperCase();
    return this.formatPrice(invoice.amount, currency, minorUnitFactorFor(currency));
  }

  /**
   * A billing date.
   *
   * Was pinned to `es-MX` — one market's format shown to nineteen — and rendered in the browser's
   * timezone rather than the tenant's. Both come from `FormatService` now.
   */
  formatDate(iso: string | null): string {
    if (!iso) return '—';
    return this.format.date(iso, 'dateLong') || '—';
  }

  /**
   * Stripe's subscription status, in the reader's language.
   *
   * The status values are Stripe's own vocabulary and are stable, so they map to keys rather than
   * being shown raw. An unrecognised one falls back to the code itself: a new Stripe status must
   * be visible as something, and inventing a label for it would be worse than showing what it is.
   */
  statusLabel(status: string | undefined): string {
    if (!status) return '—';
    return translateOrLiteral(
      this.translate,
      composeKey('billing.subscription_status', status),
      undefined,
      status,
    );
  }

  /** Paying, or owed something: what a subscription's status asks of the reader. */
  statusTone(status: string): VxTone {
    if (SubscriptionStanding.GOOD_STANDING.has(status)) return 'ok';
    return SubscriptionStanding.IN_ARREARS.has(status) ? 'warning' : 'neutral';
  }

  /** What an invoice was for: the provider's own description, or the reader's words for one. */
  invoiceDescription(invoice: BillingInvoice): string {
    if (invoice.description) return invoice.description;
    return invoice.number
      ? this.translate.instant('billing.invoice_numbered', { number: invoice.number })
      : this.translate.instant('billing.subscription_invoice');
  }

  /** A billing-history invoice's Stripe status, in the reader's language; an unknown one as itself. */
  invoiceStatusLabel(status: string | undefined): string {
    if (!status) return '—';
    return translateOrLiteral(this.translate, composeKey('billing.invoice_status', status), undefined, status);
  }

  /**
   * A plan's pitch, in the reader's language.
   *
   * The catalogue endpoint sends a translation key (`billing.plans.pro.description`); a row seeded
   * before that change still carries the old Spanish sentence, and that is printed as it stands
   * rather than as a key nobody can read.
   */
  /**
   * A metered resource in the reader's language. It was the API identifier with its first
   * underscore replaced — «invoices/mes», «journal entries» — in a Spanish screen (QA M-10).
   */
  resourceLabel(resource: string): string {
    const key = `saas.resources.${resource}`;
    const label = this.translate.instant(key);
    return label === key ? resource.replace(/_/g, ' ') : label;
  }

  planDescription(description: string | null | undefined): string {
    return translateOrLiteral(this.translate, description);
  }
}
