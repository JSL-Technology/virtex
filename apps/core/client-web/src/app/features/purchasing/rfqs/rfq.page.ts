import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { FormBuilder, FormGroup, FormRecord, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Observable, map, of, switchMap } from 'rxjs';
import { FORMAT_PIPES, FormatService, tenantToday, TranslateModule, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { DocumentShellComponent } from '../../../shared/components/gestures';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { PurchasingService, QuoteStanding, Rfq, RfqComparison } from '../data/purchasing.service';
import { RFQ_TONE } from './rfqs.page';
import { refreshable } from '../../../core/http/reads/refreshable';
import { unitPriceField } from '@virtex/shared/money';
import { purchaseTaxRates } from '../data/purchase-tax-rates';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { VxTaxRateComponent } from '../../../shared/components/tax-rate';

interface QuotedPrice {
  unitPrice: number | null;
  taxRate: number | null;
}

/** Where a quotation stands, in one word and one colour: the first of these that applies. */
export function standingOf(quote: QuoteStanding): { key: string; tone: VxTone } {
  if (quote.status !== 'RECEIVED') return { key: `purchasing.rfqs.quote_status.${quote.status}`, tone: quote.status === 'AWARDED' ? 'ok' : 'neutral' };
  if (quote.cheapest) return { key: 'purchasing.rfqs.cheapest', tone: 'ok' };
  if (!quote.complete) return { key: 'purchasing.rfqs.incomplete', tone: 'warning' };
  if (!quote.current) return { key: 'purchasing.rfqs.expired', tone: 'danger' };
  if (!quote.supplierActive) return { key: 'purchasing.rfqs.blocked', tone: 'danger' };
  return { key: 'purchasing.rfqs.eligible', tone: 'neutral' };
}

/**
 * One request for quotation: who was asked, what each answered, side by side, and which one was
 * awarded —it becomes a draft purchase order at its prices—. A dearer winner takes a written reason.
 */
@Component({
  selector: 'app-rfq-page',
  imports: [NonePipe, ReactiveFormsModule, RouterLink, TranslateModule, VxNumberInputDirective, VxTaxRateComponent, ...FORMAT_PIPES, ...VX_FORM_A11Y, VxDateFieldComponent, DocumentShellComponent, HasPermissionDirective, VxBadgeComponent],
  templateUrl: './rfq.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RfqPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly purchasing = inject(PurchasingService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
  private readonly format = inject(FormatService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly router = inject(Router);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  readonly id = input.required<string>();

  protected readonly rfqRead = refreshable(
    () =>
      this.purchasing.rfq(this.id()).pipe(
        //  A draft has not been asked of anybody yet: there is nothing to compare.
        switchMap((rfq) => {
          const comparison: Observable<RfqComparison | null> = rfq.status === 'DRAFT' ? of(null) : this.purchasing.rfqComparison(rfq.id);
          return comparison.pipe(map((compared) => ({ rfq, comparison: compared })));
        }),
      ),
    {
      failed: 'purchasing.rfqs.load_one_failed',
      answered: ({ rfq }) => {
        this.startQuote(rfq);
        this.tab?.setTitle(rfq.number);
      },
    },
  );
  readonly rfq = computed<Rfq | null>(() => this.rfqRead.value()?.rfq ?? null);
  readonly comparison = computed<RfqComparison | null>(() => this.rfqRead.value()?.comparison ?? null);
  readonly busy = signal(false);

  /** What a supplier answered, one price per line of the request. */
  readonly quote: FormGroup = this.fb.group({
    supplierId: ['', [Validators.required]],
    validUntil: [null as string | null, [Validators.required]],
    leadTimeDays: [null as number | null, [Validators.min(0)]],
    reference: ['', [Validators.maxLength(60)]],
    prices: this.fb.record({}),
  });

  protected readonly tone = computed(() => RFQ_TONE[this.rfq()?.status ?? 'DRAFT']);
  protected readonly suppliers = computed(() => this.rfq()?.suppliers ?? []);
  protected readonly invited = computed(() => this.suppliers().map((one) => one.supplierName ?? '—').join(', '));
  protected readonly standingOf = standingOf;

  /** A quotation is dated the day it is recorded. */
  protected readonly taxRates = purchaseTaxRates(() => ({ date: tenantToday(), supplierId: this.quote.get('supplierId')!.value as string }));

  ngOnInit(): void {
    this.rfqRead.load();
    this.taxRates.follow();
    this.quote.get('supplierId')!.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.taxRates.follow());
  }

  async send(rfq: Rfq): Promise<void> {
    const consent = await this.consequences.ask('send_rfq', { number: rfq.number });
    if (consent) this.act(this.purchasing.sendRfq(rfq.id, consent), 'purchasing.rfqs.sent');
  }

  async cancel(rfq: Rfq): Promise<void> {
    const consent = await this.consequences.ask('cancel_rfq', { number: rfq.number });
    if (consent) this.act(this.purchasing.cancelRfq(rfq.id, consent), 'purchasing.rfqs.cancelled');
  }

  recordQuote(rfq: Rfq): void {
    const { supplierId, validUntil, leadTimeDays, reference, prices } = this.quote.value as {
      supplierId: string;
      validUntil: string;
      leadTimeDays: number | null;
      reference: string;
      prices: Record<string, QuotedPrice>;
    };
    const lines = Object.entries(prices)
      .filter(([, price]) => price.unitPrice !== null)
      .map(([rfqLineId, price]) => ({ rfqLineId, unitPrice: Number(price.unitPrice), ...(price.taxRate === null ? {} : { taxRate: price.taxRate }) }));
    if (this.quote.invalid || lines.length === 0) {
      this.quote.markAllAsTouched();
      this.notifications.showError('purchasing.rfqs.quote_incomplete');
      return;
    }
    this.act(
      this.purchasing.recordQuote(rfq.id, {
        supplierId,
        validUntil,
        lines,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(leadTimeDays !== null ? { leadTimeDays: Number(leadTimeDays) } : {}),
      }),
      'purchasing.rfqs.quote_recorded',
    );
  }

  /** The cheapest eligible quotation needs no reason; any other does. */
  async award(rfq: Rfq, quote: QuoteStanding, currencyCode: string): Promise<void> {
    const shown = { supplier: quote.supplierName ?? '—', total: this.format.money(quote.total, currencyCode) };
    const consent = quote.cheapest ? await this.consequences.ask('award_rfq', shown) : await this.consequences.ask('award_dearer_rfq', shown);
    if (!consent) return;
    this.busy.set(true);
    this.purchasing.awardQuote(rfq.id, quote.quoteId, consent).subscribe({
      next: (order) => {
        this.busy.set(false);
        this.notifications.showSuccess('purchasing.rfqs.awarded');
        void this.router.navigateByUrl(this.organization.urlFor(`/purchasing/orders/${order.id}/edit`));
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  goToList(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/purchasing/rfqs'));
  }

  private startQuote(rfq: Rfq): void {
    const prices = this.quote.get('prices') as FormRecord;
    for (const id of Object.keys(prices.controls)) prices.removeControl(id);
    for (const line of rfq.lines ?? [])
      prices.addControl(
        line.id,
        this.fb.group({
          unitPrice: [null as number | null, [unitPriceField()]],
          taxRate: [null as number | null, [Validators.min(0), Validators.max(1)]],
        }),
      );
    this.quote.reset({ supplierId: '', validUntil: null, leadTimeDays: null, reference: '' });
  }

  private act(request: Observable<unknown>, doneKey: string): void {
    this.busy.set(true);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess(doneKey);
        this.rfqRead.load();
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  private fail(error: unknown): void {
    this.busy.set(false);
    this.notifications.showHttpError(error, 'purchasing.rfqs.not_saved');
  }
}
