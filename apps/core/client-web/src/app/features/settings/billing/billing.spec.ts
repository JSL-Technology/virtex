import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { provideTranslateService } from '@ngx-translate/core';
import { Observable, Subject, of, throwError } from 'rxjs';
import { BillingPage } from './billing.page';
import { BillingOverview, BillingService } from '../../../core/services/billing';
import { readMock } from '../../../../testing/service-mocks';
import { StepUpService } from '../../../core/services/step-up.service';
import { SettingsShellService } from '../shell/settings-shell.service';
import { Router, provideRouter } from '@angular/router';
import { LocaleStore } from '@virtex/shared/ui-i18n';

/**
 * The billing screen has one way to change plan, and it is the server's to route.
 *
 * It used to choose: a subscription it recognised as live went to the provider's portal, anything
 * else to a checkout that BUYS a subscription — so every tenant whose subscription the screen did
 * not recognise was sold a second one beside the first. And a company billed through its parent
 * was offered the parent's card and the parent's plan to change.
 */
describe('BillingPage', () => {
  let fixture: ComponentFixture<BillingPage>;
  let page: BillingPage;

  const overview = (over: Partial<BillingOverview> = {}): BillingOverview => ({
    plan: { slug: 'starter', name: 'Starter', monthlyPrice: 2900, currency: 'USD', minorUnits: 100 },
    subscription: { status: 'active', currentPeriodEnd: null, cancelAtPeriodEnd: false, managedBy: 'provider' },
    paymentMethod: null,
    billedThrough: null,
    ...over,
  });

  const billing = {
    plans: signal([{ id: 'p-pro', slug: 'pro', name: 'Pro', description: '', monthlyPrice: 7900, currency: 'USD', minorUnits: 100 }]),
    plansRead: readMock(),
    getUsage: jest.fn(() => of([])),
    getOverview: jest.fn(() => of(overview())),
    getInvoices: jest.fn(() => of([])),
    confirmCheckout: jest.fn((): Observable<BillingOverview | null> => of(overview())),
    reconcileSubscription: jest.fn(() => of(overview({ plan: { slug: 'pro', name: 'Pro', monthlyPrice: 7900, currency: 'USD', minorUnits: 100 } }))),
    changePlan: jest.fn(() => of(true)),
    openBillingPortal: jest.fn(() => of(true)),
    loadPlans: jest.fn(),
  };
  const stepUp = {
    requireStepUp: jest.fn((_scope: unknown, _vcr: unknown, action: () => unknown) => action()),
  };

  const create = async (search = '', canEdit = true, countryCode = 'US') => {
    await TestBed.configureTestingModule({
      imports: [BillingPage],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideTranslateService(),
        { provide: BillingService, useValue: billing },
        { provide: StepUpService, useValue: stepUp },
        { provide: SettingsShellService, useValue: { canEdit: signal(canEdit) } },
      ],
    }).compileComponents();
    TestBed.inject(LocaleStore).setTenantContext({ countryCode } as never);
    await TestBed.inject(Router).navigateByUrl(`/#settings/billing${search}`);
    fixture = TestBed.createComponent(BillingPage);
    page = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  };

  beforeEach(() => {
    jest.clearAllMocks();
    billing.getOverview.mockReturnValue(of(overview()));
  });

  it('changes plan through the one call, whatever the subscription looks like from here', async () => {
    await create();
    page.selectPlan('pro');
    page.confirmPlanChange();

    expect(billing.changePlan).toHaveBeenCalledWith('pro');
    // The portal is for the card and for cancelling; choosing a plan never opens it blind.
    expect(billing.openBillingPortal).not.toHaveBeenCalled();
  });

  it('records a plan change the customer confirmed on the provider’s page, without waiting for the webhook', async () => {
    await create('?plan_change=confirmed');

    expect(billing.reconcileSubscription).toHaveBeenCalledTimes(1);
    expect(page.overview()?.plan?.slug).toBe('pro');
    // The marker is removed, so a reload does not reconcile again.
    expect(TestBed.inject(Router).url).toBe('/#settings/billing');
  });

  it('says a payment is complete only once the server confirms it', async () => {
    const answer = new Subject<BillingOverview | null>();
    billing.confirmCheckout.mockReturnValue(answer);
    await create('?session_id=cs_1');
    const banner = () => fixture.nativeElement.querySelector('.billing-outcome')?.textContent;
    expect(banner()).toContain('billing.checkout.confirming');
    // The limits are the plan's: read before it changes, they were those of the plan just left.
    expect(billing.getUsage).not.toHaveBeenCalled();

    answer.next(overview());
    await fixture.whenStable();
    expect(banner()).toContain('billing.checkout.applied');
    expect(billing.getUsage).toHaveBeenCalledTimes(1);
  });

  /** An invented session read «Payment complete! We are activating your subscription…» for good. */
  it('says when it could not, shows the plan as it is, and lets the person ask again', async () => {
    billing.confirmCheckout.mockReturnValue(of(null));
    await create('?session_id=cs_1');
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.billing-outcome')?.textContent).toContain('billing.checkout.unconfirmed');
    expect(billing.getOverview).toHaveBeenCalled();

    billing.confirmCheckout.mockReturnValue(of(overview()));
    element.querySelector<HTMLButtonElement>('.billing-outcome button')?.click();
    await fixture.whenStable();
    expect(billing.confirmCheckout).toHaveBeenCalledTimes(2);
    expect(element.querySelector('.billing-outcome')?.textContent).toContain('billing.checkout.applied');
  });

  it('a company billed through its parent sees whose billing it is, and is offered nothing to change', async () => {
    billing.getOverview.mockReturnValue(
      of(
        overview({
          subscription: { status: 'active', currentPeriodEnd: null, cancelAtPeriodEnd: false, managedBy: 'parent_organization' },
          billedThrough: { organizationId: 'org-parent', name: 'QA Matriz' },
        }),
      ),
    );
    await create();

    expect(page.billedThrough()?.name).toBe('QA Matriz');
    // Its invoices are the parent's: they are not asked for.
    expect(billing.getInvoices).not.toHaveBeenCalled();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('billing.billed_through_parent');
    expect(element.querySelector('.plan-card, .plan-change')).toBeNull();
  });

  // It asked for the plans without saying where the company is, and quoted them in the platform's
  // base currency to a company billed in its market's.
  it('quotes the plans of the company’s own market', async () => {
    await create('', true, 'DO');
    expect(billing.loadPlans).toHaveBeenCalledWith('DO');
  });

  // «No tienes un plan: elige uno» was what a company with a plan read when it could not be read.
  it('says the plan could not be read, and does not offer to choose one as if there were none', async () => {
    billing.getOverview.mockReturnValue(throwError(() => ({ status: 503 })));
    await create();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('vx-error-state')).not.toBeNull();
    expect(element.textContent).not.toContain('settings.billing.plans');
    expect(element.querySelector('.plan-card')).toBeNull();

    billing.getOverview.mockReturnValue(of(overview()));
    element.querySelector<HTMLButtonElement>('vx-error-state button')?.click();
    await fixture.whenStable();
    expect(element.textContent).toContain('Starter');
  });

  /** Choosing a plan and the card are `billing:manage`; reading what is paid is not (V-06). */
  it('whoever may only read it sees the plan and the plans, and no way to change them', async () => {
    await create('', false);
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Starter');
    expect(element.textContent).toContain('settings.billing.plans');
    expect(element.querySelector('.plan-card')).not.toBeNull();
    expect(element.querySelector('button.plan-card, .plan-card button, .plan-change')).toBeNull();
  });

  it('words an invoice the provider did not describe in the reader’s language', async () => {
    await create();
    const base = { id: 'in_1', date: '2026-11-01', amount: 2900, currency: 'USD', minorUnits: 100, status: 'paid', pdfUrl: null, hostedUrl: null };

    expect(page.invoiceDescription({ ...base, number: 'A-1', description: 'Pro plan' })).toBe('Pro plan');
    expect(page.invoiceDescription({ ...base, number: 'A-1', description: null })).toBe('billing.invoice_numbered');
    expect(page.invoiceDescription({ ...base, number: null, description: null })).toBe('billing.subscription_invoice');
  });
});
