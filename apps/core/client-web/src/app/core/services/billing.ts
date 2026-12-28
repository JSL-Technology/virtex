import { Injectable, signal, inject, computed } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { Observable, of, throwError } from 'rxjs';
import { map, catchError } from 'rxjs/operators';
import type { BillingManager, QuotaPeriodValue } from '@virtex/shared/types';
import { Plan } from '../models/plan.model';
import { IS_PUBLIC_API } from '../tokens/http-context.tokens';
import { environment } from '../../../environments/environment';
import { NotificationService } from './notification';
import { refreshable } from '../http/reads/refreshable';

export interface BillingPaymentMethod {
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export interface BillingSubscription {
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /**
   * The payment provider's subscription; the platform's own record (granted plan, trial), with no
   * card behind it; or the parent company's, which this company is billed through.
   */
  managedBy: BillingManager;
}

export interface BillingOverview {
  plan: {
    slug: string;
    name: string;
    monthlyPrice: number | null;
    /** ISO 4217 the tenant is billed in. */
    currency: string;
    /** Minor units per unit of `currency` (1 for CLP/PYG, 100 otherwise). */
    minorUnits: number;
  } | null;
  subscription: BillingSubscription | null;
  paymentMethod: BillingPaymentMethod | null;
  /** The company this one is billed through, when it does not manage its own billing. */
  billedThrough: { organizationId: string; name: string } | null;
}

export interface BillingInvoice {
  id: string;
  number: string | null;
  date: string;
  /** The provider's own description; `null` when it has none, and the screen words one. */
  description: string | null;
  /** In the provider's units: `minorUnits` of them make one of `currency`. */
  amount: number;
  currency: string;
  minorUnits: number;
  status: string;
  pdfUrl: string | null;
  hostedUrl: string | null;
}

/** One row of `GET /saas/usage`: a metered quota, or a capability the plan includes or not. */
export type UsageMetric =
  | { resource: string; type: 'numeric'; used: number; limit: number; isUnlimited: boolean; period: QuotaPeriodValue }
  | { resource: string; type: 'boolean'; isEnabled: boolean; used: null; limit: null };

@Injectable({ providedIn: 'root' })
export class BillingService {
  /** Turns the API's error contract (`code`, `messageKey`, `params`) into the reader's sentence. */
  private readonly errorText = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private http = inject(HttpClient);
  private apiUrl = environment.apiUrl;

  /** The market the catalogue is quoted for; '' while it is not known, and then in the base currency. */
  private readonly market = signal('');

  // Public on purpose: plans are shown on the unauthenticated registration page. IS_PUBLIC_API tells
  // the auth interceptor NOT to attempt a token refresh or a forced logout if this ever 401s, which
  // bounced an anonymous visitor to /auth/login just for viewing plans.
  readonly plansRead = refreshable(() =>
    this.http.get<Plan[]>(`${this.apiUrl}/saas/plans`, {
      params: this.market() ? { country: this.market() } : {},
      context: new HttpContext().set(IS_PUBLIC_API, true),
    }),
  );
  readonly plans = computed<Plan[]>(() => this.plansRead.value() ?? []);

  /**
   * The catalogue of a market.
   *
   * The country is not optional decoration: it decides the currency AND the amount, which the
   * server resolves together from one table. Without it every visitor was quoted the base currency
   * while Checkout billed the market's; so was a company choosing another plan in its settings.
   */
  loadPlans(countryCode: string | null | undefined): void {
    this.market.set((countryCode ?? '').toUpperCase());
    this.plansRead.load();
  }

  getUsage(): Observable<UsageMetric[]> {
    return this.http.get<UsageMetric[]>(`${this.apiUrl}/saas/usage`);
  }

  getOverview(): Observable<BillingOverview> {
    return this.http.get<BillingOverview>(`${this.apiUrl}/payment/overview`);
  }

  /** Reconciles the org's plan after returning from Checkout (no webhook needed). */
  confirmCheckout(sessionId: string): Observable<BillingOverview | null> {
    return this.http.post<BillingOverview>(`${this.apiUrl}/payment/checkout/confirm`, { sessionId }).pipe(
      catchError(err => {
        console.error('Failed to confirm checkout', err);
        return of(null);
      })
    );
  }

  /**
   * Records the subscription as the provider has it now, after the browser returns from changing it
   * on the provider's page — without waiting for the webhook, which never arrives in development.
   */
  reconcileSubscription(): Observable<BillingOverview | null> {
    return this.http.post<BillingOverview>(`${this.apiUrl}/payment/subscription/reconcile`, {}).pipe(
      catchError(err => {
        console.error('Failed to reconcile the subscription', err);
        return of(null);
      })
    );
  }

  getInvoices(): Observable<BillingInvoice[]> {
    return this.http.get<BillingInvoice[]>(`${this.apiUrl}/payment/invoices`);
  }

  /**
   * Moves the organization to a plan and sends the browser where the change is completed.
   *
   * The server decides how: a subscription in force has its price changed on the provider's
   * confirmation page, an organization without one goes to buy it. The client used to decide —
   * and for every subscription it did not recognise as live it bought a second one beside the
   * first. Returns false when the response carries nowhere to go.
   */
  changePlan(planSlug: string): Observable<boolean> {
    const plan = this.plans().find(p => p.slug === planSlug || p.id === planSlug);
    if (!plan) {
      return throwError(() => new Error(this.translate.instant('payment.plan_unavailable_for_purchase')));
    }

    // Only the plan travels. The provider's price and every redirect are resolved server-side: a
    // client-supplied return URL made this an open redirect issued from the provider's own origin,
    // and a client-supplied price let a caller subscribe to any price on the account.
    return this.http.post<{ url: string }>(`${this.apiUrl}/payment/plan-change`, {
      planSlug: plan.slug,
    }).pipe(
      map(res => {
        if (res.url) {
          window.location.href = res.url;
          return true;
        }
        return false;
      }),
      catchError(err => {
        console.error('Plan change failed', err);
        const message = this.errorText.httpErrorMessage(err, 'errors.start_payment');
        return throwError(() => new Error(message));
      })
    );
  }

  /**
   * Opens the provider's billing portal, where a subscriber updates the payment method or cancels.
   * Changing plan is `changePlan`, which takes the customer straight to the plan they chose.
   */
  openBillingPortal(): Observable<boolean> {
    // No body: the return URL is built server-side from FRONTEND_URL.
    return this.http.post<{ url: string }>(`${this.apiUrl}/payment/portal-session`, {}).pipe(
      map(res => {
        if (res.url) {
          window.location.href = res.url;
          return true;
        }
        return false;
      }),
      catchError(err => {
        console.error('Portal session failed', err);
        const message = this.errorText.httpErrorMessage(err, 'errors.open_billing_portal');
        return throwError(() => new Error(message));
      })
    );
  }
}
