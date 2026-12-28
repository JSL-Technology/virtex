import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';

import { LucideAngularModule, PlusCircle, Trash2, Upload } from 'lucide-angular';
import { currencyField } from '@virtex/shared/formats';
import { TranslateModule, FORMAT_PIPES, LocaleStore, VxNumberInputDirective, tenantToday } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { ExchangeRateType, ExchangeRateTypeValue, RateScopeValue } from '@virtex/shared/types';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { VxPagerComponent } from '../../../shared/components/pager';
import { DateRangeValue, VX_DATE, orderedRange } from '../../../shared/components/date';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { Currency, CurrenciesService } from '../data/currencies.service';
import {
  ExchangeRateRow,
  ExchangeRatesService,
  OfficialRateSource,
  ResolvedRate,
  parseRateTable,
} from '../data/exchange-rates.service';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { VxFileInputComponent } from '../../../shared/components/file-input/file-input.component';
import { refreshable } from '../../../core/http/reads/refreshable';
import { unitPriceField } from '@virtex/shared/money';

// The company's today, not the browser's or UTC (QA R3-M02).
const todayIso = (): string => tenantToday();

/**
 * Exchange rates (audit H-09): the rates the company's documents convert at.
 *
 * The server had them — a shared market table refreshed from a provider, a table of the
 * company's own rates that wins over it, and a resolver that explains which one a document used —
 * and no screen showed any of it. Settings › Currencies configured how old a rate may be, over
 * rates nobody could see or enter. Here: the history, recording a rate (the authority's official
 * one is often published where no API reaches), importing a month of them, removing a typo, and
 * asking which rate a document dated on a given day would use.
 */
@Component({
  selector: 'app-exchange-rates-page',
  standalone: true,
  imports: [VxEmptyStateComponent, VxFileInputComponent, VxNumberInputDirective, ...VX_DATE, 
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    LucideAngularModule,
    ...FORMAT_PIPES,
    ...VX_FORM_A11Y,
    ListShellComponent,
    VxBadgeComponent,
    VxPagerComponent,
    HasPermissionDirective,
  ],
  templateUrl: './exchange-rates.page.html',
  styleUrls: ['./exchange-rates.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExchangeRatesPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly rates = inject(ExchangeRatesService);
  private readonly currenciesApi = inject(CurrenciesService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
  private readonly locale = inject(LocaleStore);

  protected readonly AddIcon = PlusCircle;
  protected readonly ImportIcon = Upload;
  protected readonly DeleteIcon = Trash2;
  protected readonly rateTypes = Object.values(ExchangeRateType);

  protected readonly rowsRead = refreshable(
    () =>
      this.rates.history({
        currency: this.currencyFilter() || null,
        rateType: this.typeFilter() || null,
        scope: this.scopeFilter(),
        from: this.fromFilter() || null,
        to: this.toFilter() || null,
        page: this.page(),
        limit: this.limit(),
      }),
    {
      failed: 'currencies.rates.load_failed',
    },
  );
  readonly rows = computed<ExchangeRateRow[]>(() => this.rowsRead.value()?.items ?? []);
  protected readonly currenciesRead = refreshable(() => this.currenciesApi.getCurrencies());
  readonly currencies = computed<Currency[]>(() => {
    const list = this.currenciesRead.value();
    return list === undefined ? [] : [...(list ?? [])].sort((a, b) => a.code.localeCompare(b.code));
  });
  readonly total = computed(() => this.rowsRead.latest()?.total ?? 0);
  readonly page = signal(1);
  readonly limit = signal(100);
  readonly currencyFilter = signal('');
  readonly typeFilter = signal<ExchangeRateTypeValue | ''>('');
  readonly scopeFilter = signal<RateScopeValue>('ALL');
  /** The dates the rates are listed for, both ends optional; bound two ways with the period field. */
  readonly fromFilter = signal<string | null>(null);
  readonly toFilter = signal<string | null>(null);
  readonly empty = computed(() => !this.rowsRead.loading() && !this.rowsRead.error() && this.rows().length === 0);

  readonly recording = signal(false);
  readonly saving = signal(false);
  readonly importing = signal(false);
  readonly importText = signal('');
  readonly importPreview = computed(() => parseRateTable(this.importText()));
  /** The rate a document of that day would convert at: looked up on request. */
  private readonly wanted = signal<{ from: string; to: string; date: string; rateType: ExchangeRateTypeValue | null } | null>(null);
  protected readonly resolvedRead = refreshable(
    () => {
      const { from, to, date, rateType } = this.wanted()!;
      return this.rates.resolve(from, to, date, rateType);
    },
    { failed: 'currencies.rates.no_rate' },
  );
  readonly resolved = computed<ResolvedRate | null>(() => this.resolvedRead.value() ?? null);

  /** The company's functional currency: what a rate is usually quoted into. */
  readonly baseCurrency = computed(() => this.locale.currency());

  /** Who publishes the official rate in the company's currency, and whether it arrives on its own (FINB-03). */
  private readonly sourcesRead = refreshable(() => this.rates.officialSources());
  readonly officialSource = computed<OfficialRateSource | null>(
    () => this.sourcesRead.value()?.find((source) => source.quoteCurrency === this.baseCurrency()) ?? null,
  );
  /** Which of the three things the company is told: it arrives on its own, not yet, or it is entered here. */
  readonly officialSourceState = computed<'automatic' | 'not_active' | 'manual' | null>(() => {
    const source = this.officialSource();
    if (!source) return null;
    if (!source.feed) return 'manual';
    return source.feed.status === 'ACTIVE' ? 'automatic' : 'not_active';
  });

  readonly form = this.fb.group({
    fromCurrency: ['USD', [Validators.required, currencyField]],
    toCurrency: ['', [Validators.required, currencyField]],
    date: [todayIso(), [Validators.required]],
    rate: [null as number | null, [Validators.required, unitPriceField('some')]],
    rateType: ['OFFICIAL' as ExchangeRateTypeValue, [Validators.required]],
    source: ['', [Validators.maxLength(32)]],
  });

  readonly lookup = this.fb.group({
    from: ['USD', [Validators.required]],
    to: ['', [Validators.required]],
    date: [todayIso(), [Validators.required]],
    rateType: ['' as ExchangeRateTypeValue | ''],
  });

  ngOnInit(): void {
    const base = this.baseCurrency() ?? '';
    this.form.patchValue({ toCurrency: base });
    this.lookup.patchValue({ to: base });
    this.sourcesRead.load();
    this.currenciesRead.load();
    this.load();
  }

  load(): void {
    //  An inverted period has no rates: the field says so, and the list stays as it was rather
    //  than turning into an empty one that reads as «no rates» — whichever filter asked.
    if (!orderedRange({ from: this.fromFilter(), to: this.toFilter() })) return;
    this.rowsRead.load();
  }

  applyFilters(): void {
    this.page.set(1);
    this.load();
  }

  /** The period, once per change; both ends are already in the two filters. */
  onRangeChange(range: DateRangeValue): void {
    if (orderedRange(range)) this.applyFilters();
  }

  goToPage(page: number): void {
    this.page.set(page);
    this.load();
  }

  changePageSize(size: number): void {
    this.limit.set(size);
    this.applyFilters();
  }

  save(): void {
    const raw = this.form.getRawValue();
    if (this.form.invalid || (raw.fromCurrency ?? '').toUpperCase() === (raw.toCurrency ?? '').toUpperCase()) {
      this.form.markAllAsTouched();
      this.notifications.showError('currencies.rates.form_invalid');
      return;
    }
    this.saving.set(true);
    this.rates
      .record({
        fromCurrency: (raw.fromCurrency ?? '').toUpperCase(),
        toCurrency: (raw.toCurrency ?? '').toUpperCase(),
        date: raw.date as string,
        rate: Number(raw.rate),
        rateType: raw.rateType as ExchangeRateTypeValue,
        source: (raw.source ?? '').trim() || undefined,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.recording.set(false);
          this.form.patchValue({ rate: null, source: '' });
          this.notifications.showSuccess('currencies.rates.recorded');
          this.applyFilters();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'currencies.rates.save_failed');
        },
      });
  }

  onFile(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    file.text().then((text) => this.importText.set(text));
  }

  confirmImport(): void {
    const { rates, invalidLines } = this.importPreview();
    if (invalidLines.length || rates.length === 0) {
      this.notifications.showError('currencies.rates.import_has_invalid_lines', { lines: invalidLines.join(', ') || '—' });
      return;
    }
    this.saving.set(true);
    this.rates.importRates(rates).subscribe({
      next: (result) => {
        this.saving.set(false);
        this.importing.set(false);
        this.importText.set('');
        this.notifications.showSuccess('currencies.rates.imported', { count: result.imported });
        this.applyFilters();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.notifications.showHttpError(error, 'currencies.rates.import_failed');
      },
    });
  }

  async remove(row: ExchangeRateRow): Promise<void> {
    if (row.scope !== 'TENANT') return;
    const consent = await this.consequences.ask('delete_exchange_rate', { pair: `${row.fromCurrency}/${row.toCurrency}`, date: row.date });
    if (!consent) return;
    this.rates.remove(row.id, consent).subscribe({
      next: () => {
        this.notifications.showSuccess('currencies.rates.deleted');
        this.load();
      },
      error: (error: unknown) => this.notifications.showHttpError(error, 'currencies.rates.delete_failed'),
    });
  }

  resolve(): void {
    const raw = this.lookup.getRawValue();
    if (this.lookup.invalid) return;
    this.wanted.set({
      from: (raw.from ?? '').toUpperCase(),
      to: (raw.to ?? '').toUpperCase(),
      date: raw.date as string,
      rateType: (raw.rateType || null) as ExchangeRateTypeValue | null,
    });
    this.resolvedRead.load();
  }
}
