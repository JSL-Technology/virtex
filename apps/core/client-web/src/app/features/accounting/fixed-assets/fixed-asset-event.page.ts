import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Observable, map, merge } from 'rxjs';
import { TranslateModule, FORMAT_PIPES, FormatService, LocaleStore, tenantToday } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { DraftShellComponent, DraftProblem } from '../../../shared/components/gestures';
import { VX_SELECT } from '../../../shared/components/select';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { VxAmountComponent } from '../../../shared/components/amount';
import { NotificationService } from '../../../core/services/notification';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { disposalProceedsAccounts, disposalResultAccounts } from '../../../core/services/account-selection';
import { Account } from '../../../core/models/account.model';
import { CurrenciesService, Currency } from '../../../core/api/currencies.service';
import { VxBranchLabelComponent, VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import { CapitalizationInput, FixedAsset, FixedAssetEventAssessment, FixedAssetEventInput, FixedAssetEventType, FixedAssetsService } from '../data/fixed-assets.service';
import { CapitalizationFieldsComponent, capitalizationGroup, capitalizationOf } from './capitalization-fields.component';

const TYPES: readonly FixedAssetEventType[] = ['ADDITION', 'IMPAIRMENT', 'IMPAIRMENT_REVERSAL', 'REVALUATION', 'PARTIAL_DISPOSAL', 'TRANSFER'];

/** How the part that leaves is stated: by the units the asset groups, by the part's cost, or as a share of it. */
export type PartMeasure = 'units' | 'cost' | 'share';

const given = (value: unknown): boolean => value !== null && value !== undefined && String(value) !== '';

/** What is missing from the form, as a message and what it names. */
type Problem = { problem: string; params?: Record<string, unknown> };

/**
 * An event of an asset, recorded (audit 2026-11-07, FINB-16): a later cost that is part of it
 * (IAS 16.13), an impairment down to its recoverable amount (IAS 36.59), its reversal, never above
 * what it would carry had it never been impaired (IAS 36.117), or — for a class carried at fair
 * value — a revaluation (IAS 16.31-40). What it will record — the carrying amount before and after,
 * a reversal's cap, what the surplus and the result take — is worked out by the server, the way
 * recording it does, before it is saved.
 *
 * The result's account is asked when the result takes a part: always for an asset carried at cost;
 * for a revalued one, when its surplus does not take all of it — which the preview says.
 *
 * A part that leaves (IAS 16.67-72) — 25 of 100 chairs, a truck's engine replaced (16.70) — is
 * stated one way: by units, by its cost, or as a share. What it carried on the day, its last days'
 * depreciation by the asset's convention, and so whether it leaves at a gain or a loss, are the
 * server's to work out: saving one previews it first, so the account the result needs is the one
 * asked. A transfer to another branch values nothing and posts nothing: the ledger keeps no branch
 * on its lines, so it is the register's document, with its day, in the asset's history.
 */
@Component({
  selector: 'app-fixed-asset-event-page',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    TranslateModule,
    ...FORMAT_PIPES,
    ...VX_FORM_A11Y,
    ...VX_SELECT,
    DraftShellComponent,
    VxDateFieldComponent,
    VxAmountComponent,
    VxBranchPickerComponent,
    VxBranchLabelComponent,
    CapitalizationFieldsComponent,
  ],
  templateUrl: './fixed-asset-event.page.html',
  styleUrls: ['../../../shared/styles/document-form.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FixedAssetEventPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly assets = inject(FixedAssetsService);
  private readonly accounts = inject(ChartOfAccountsApiService);
  private readonly currenciesService = inject(CurrenciesService);
  protected readonly locale = inject(LocaleStore);
  private readonly format = inject(FormatService);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  private readonly destroyRef = inject(DestroyRef);

  readonly id = input.required<string>();
  /** `?type=`: which event — an addition unless it names another. */
  readonly type = input<string | undefined>();

  readonly asset = signal<FixedAsset | null>(null);
  readonly assessment = signal<FixedAssetEventAssessment | null>(null);
  readonly previewing = signal(false);
  readonly saving = signal(false);
  readonly problems = signal<DraftProblem[]>([]);

  readonly form = this.fb.group({
    date: [tenantToday(), Validators.required],
    reason: ['', [Validators.required, Validators.maxLength(500)]],
    amount: this.fb.control<number | null>(null),
    /** An addition bought in another currency (IAS 21.21): its amount is what it cost in it at the rate of its day. */
    boughtInForeign: [false],
    transactionCurrency: [''],
    transactionAmount: this.fb.control<number | null>(null),
    transactionRate: this.fb.control<number | null>(null),
    lifeExtensionMonths: this.fb.control<number | null>(0),
    addToTaxBasis: [true],
    recoverableAmount: this.fb.control<number | null>(null),
    residualValue: this.fb.control<number | null>(null),
    counterAccountId: this.fb.control<string | null>(null),
    fairValue: this.fb.control<number | null>(null),
    usefulLifeMonths: this.fb.control<number | null>(null),
    valuer: ['', [Validators.maxLength(200)]],
    valuerIndependent: [false],
    partMeasure: this.fb.nonNullable.control<PartMeasure>('cost'),
    units: this.fb.control<number | null>(null),
    costPortion: this.fb.control<number | null>(null),
    sharePercent: this.fb.control<number | null>(null),
    proceeds: this.fb.control<number | null>(0),
    cashAccountId: this.fb.control<string | null>(null),
    gainAccountId: this.fb.control<string | null>(null),
    lossAccountId: this.fb.control<string | null>(null),
    toBranchId: this.fb.control<string | null>(null),
    capitalization: capitalizationGroup(this.fb),
  });

  /**
   * What the preview was worked out from. Changing any of it makes the preview stale — its numbers,
   * and which result account it asks for —, so it is dropped until asked again. Choosing an account
   * changes nothing it computed.
   */
  private readonly measured = [
    'date',
    'amount',
    'boughtInForeign',
    'transactionCurrency',
    'transactionAmount',
    'transactionRate',
    'lifeExtensionMonths',
    'recoverableAmount',
    'residualValue',
    'fairValue',
    'usefulLifeMonths',
    'partMeasure',
    'units',
    'costPortion',
    'sharePercent',
    'proceeds',
  ] as const;

  readonly eventType = computed<FixedAssetEventType>(() => {
    const requested = this.type();
    return TYPES.includes(requested as FixedAssetEventType) ? (requested as FixedAssetEventType) : 'ADDITION';
  });
  readonly titleKey = computed(() => `fixed_assets.events.title.${this.eventType().toLowerCase()}`);
  readonly subtitleKey = computed(() => `fixed_assets.events.subtitle.${this.eventType().toLowerCase()}`);
  /** An open tax book takes an addition into its basis unless told not to. */
  readonly hasTaxBook = computed(() => {
    const book = this.asset()?.taxBook;
    return !!book && !book.closedOn;
  });
  /** Carried at fair value since its latest revaluation: its surplus takes its share of a change first. */
  readonly revalued = computed(() => !!this.asset()?.revaluedOn);
  /** The currencies an addition may have been bought in: the company's, but not its books' own. */
  readonly currencies = signal<Currency[]>([]);
  readonly foreignCurrencies = computed(() => this.currencies().filter((currency) => currency.code.toUpperCase() !== this.locale.currency()?.toUpperCase()));
  /** Whether the addition was bought in another currency: its fields take the amount's place. */
  boughtInForeign(): boolean {
    return this.form.controls.boughtInForeign.value === true;
  }
  /** The units the asset groups: a part may leave by units only when it groups more than one. */
  readonly quantity = computed(() => Number(this.asset()?.quantity ?? 1));
  /** The ways a part's leaving can be stated, units only for an asset of several. */
  readonly partMeasures = computed<PartMeasure[]>(() => (this.quantity() > 1 ? ['units', 'cost', 'share'] : ['cost', 'share']));
  /** Whether the part was sold for something: where its proceeds go is then asked. */
  proceedsGiven(): boolean {
    return Number(this.form.controls.proceeds.value ?? 0) > 0;
  }
  /** The carrying amount now: cost less depreciation and impairment. */
  readonly carrying = computed(() => {
    const asset = this.asset();
    return asset ? Math.round((asset.cost - asset.accumulatedDepreciation - (asset.accumulatedImpairment ?? 0)) * 100) / 100 : 0;
  });
  /** Whether the result's account is asked: always at cost; for a revalued asset, when the preview says it takes a part. */
  readonly counterShown = computed(() => {
    if (this.eventType() === 'ADDITION' || this.eventType() === 'PARTIAL_DISPOSAL' || this.eventType() === 'TRANSFER') return false;
    const assessment = this.assessment();
    if (this.eventType() === 'REVALUATION' || this.revalued()) return assessment?.resultAccountRequired === true;
    return true;
  });

  /**
   * What the result's account is: an impairment's loss and a revaluation's decrease are expenses; a
   * reversal's write-back, and an increase reversing an earlier decrease, income.
   */
  protected readonly searchCounterAccounts = (query: string, limit: number): Observable<Account[]> =>
    this.accounts
      .searchAccounts(query, limit)
      .pipe(map((list) => (list ?? []).filter((account) => account.isPostable && account.isActive !== false && account.type === this.counterType())));
  /** Where a part's proceeds go — the money accounts, or a receivable for a sale on credit — and its gain or loss. */
  protected readonly searchProceeds = (query: string, limit: number): Observable<Account[]> =>
    this.accounts.searchAccounts(query, limit).pipe(map((list) => disposalProceedsAccounts(list ?? [])));
  protected readonly searchGain = (query: string, limit: number): Observable<Account[]> =>
    this.accounts.searchAccounts(query, limit).pipe(map((list) => disposalResultAccounts(list ?? [], 'gain')));
  protected readonly searchLoss = (query: string, limit: number): Observable<Account[]> =>
    this.accounts.searchAccounts(query, limit).pipe(map((list) => disposalResultAccounts(list ?? [], 'loss')));
  protected readonly resolveAccount = (id: string): Observable<Account> => this.accounts.getAccountById(id);
  protected readonly accountLabel = (account: Account): string => `${account.code} — ${this.locale.nameOf(account.name)}`;
  protected readonly accountId = (account: Account): string => account.id;

  /** The income statement side the result's part falls on. */
  private counterType(): 'EXPENSE' | 'REVENUE' {
    if (this.eventType() === 'IMPAIRMENT') return 'EXPENSE';
    if (this.eventType() === 'REVALUATION') {
      const fair = this.form.controls.fairValue.value;
      return fair !== null && fair !== undefined && Number(fair) < this.carrying() ? 'EXPENSE' : 'REVENUE';
    }
    return 'REVENUE';
  }

  ngOnInit(): void {
    if (this.eventType() === 'ADDITION') {
      this.currenciesService.getCurrencies().subscribe({ next: (list) => this.currencies.set(list ?? []), error: () => this.currencies.set([]) });
    }
    merge(...this.measured.map((name) => this.form.controls[name].valueChanges))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.assessment.set(null));
    this.assets.get(this.id()).subscribe({
      next: (asset) => {
        this.asset.set(asset);
        this.tab?.setTitle(asset.number);
        // An asset of several units loses them by units, as they are counted; one of a single unit, by the part's cost.
        if (this.form.controls.partMeasure.pristine) this.form.controls.partMeasure.setValue(Number(asset.quantity ?? 1) > 1 ? 'units' : 'cost', { emitEvent: false });
      },
      error: (error: unknown) => this.notifications.showHttpError(error, 'fixed_assets.form.load_failed'),
    });
  }

  /** What the form states, as the server reads it — or what is missing from it. */
  inputOf(): { input: FixedAssetEventInput } | Problem {
    const value = this.form.getRawValue();
    const base = { type: this.eventType(), date: value.date ?? '', reason: (value.reason ?? '').trim() };
    if (!base.reason) return { problem: 'fixed_assets.event_reason_required' };
    if (this.eventType() === 'TRANSFER') {
      const to = value.toBranchId || null;
      if (to === (this.asset()?.branchId ?? null)) return { problem: 'fixed_assets.transfer_same_branch' };
      return { input: { ...base, toBranchId: to } };
    }
    if (this.eventType() === 'PARTIAL_DISPOSAL') return this.partInput(base);
    if (this.eventType() === 'ADDITION') {
      const foreign = value.boughtInForeign === true;
      const currency = (value.transactionCurrency ?? '').trim().toUpperCase();
      if (foreign) {
        if (!currency) return { problem: 'fixed_assets.transaction_currency_required' };
        if (!(Number(value.transactionAmount) > 0)) return { problem: 'fixed_assets.transaction_amount_required', params: { currency } };
      } else if (!(Number(value.amount) > 0)) {
        return { problem: 'fixed_assets.addition_amount_required' };
      }
      const capitalization = capitalizationOf(value.capitalization);
      if ('problem' in capitalization) return capitalization;
      const rate = given(value.transactionRate) ? Math.round(Number(value.transactionRate) * 1_000_000) / 1_000_000 : null;
      return {
        input: {
          ...base,
          ...(foreign
            ? { transactionCurrency: currency, transactionAmount: Math.round(Number(value.transactionAmount) * 100) / 100, ...(rate !== null ? { transactionRate: rate } : {}) }
            : { amount: Number(value.amount) }),
          lifeExtensionMonths: Math.max(0, Math.trunc(Number(value.lifeExtensionMonths ?? 0))),
          ...(this.hasTaxBook() ? { addToTaxBasis: value.addToTaxBasis !== false } : {}),
          // An event's posting is dated the event's day: the source, without a date of its own.
          capitalization: withoutDate(capitalization.input),
        },
      };
    }
    const residual = value.residualValue !== null && value.residualValue !== undefined && String(value.residualValue) !== '' ? { residualValue: Number(value.residualValue) } : {};
    const counter = value.counterAccountId ? { counterAccountId: value.counterAccountId } : {};
    if (this.eventType() === 'REVALUATION') {
      if (value.fairValue === null || value.fairValue === undefined || String(value.fairValue) === '' || !(Number(value.fairValue) >= 0)) {
        return { problem: 'fixed_assets.revaluation_fair_value_required' };
      }
      const life = value.usefulLifeMonths !== null && value.usefulLifeMonths !== undefined && String(value.usefulLifeMonths) !== '' ? Math.trunc(Number(value.usefulLifeMonths)) : null;
      if (life !== null && !(life >= 1)) return { problem: 'fixed_assets.revaluation_life_invalid' };
      return {
        input: {
          ...base,
          fairValue: Number(value.fairValue),
          ...residual,
          ...(life !== null ? { usefulLifeMonths: life } : {}),
          ...((value.valuer ?? '').trim() ? { valuer: (value.valuer ?? '').trim() } : {}),
          valuerIndependent: value.valuerIndependent === true,
          ...counter,
        },
      };
    }
    if (value.recoverableAmount === null || value.recoverableAmount === undefined || !(Number(value.recoverableAmount) >= 0)) {
      return { problem: 'fixed_assets.recoverable_amount_required' };
    }
    // At cost the result takes all of it; a revalued asset's surplus may take it all — the server says.
    if (!value.counterAccountId && !this.revalued()) {
      return { problem: this.eventType() === 'IMPAIRMENT' ? 'fixed_assets.impairment_loss_account_required' : 'fixed_assets.reversal_income_account_required' };
    }
    return {
      input: {
        ...base,
        recoverableAmount: Number(value.recoverableAmount),
        ...counter,
        ...(this.eventType() === 'IMPAIRMENT' ? residual : {}),
      },
    };
  }

  /**
   * A part leaving, as the server reads it: one measure of what leaves, what it was sold for, and —
   * once known — where the proceeds go and which account its gain or loss takes.
   */
  private partInput(base: Pick<FixedAssetEventInput, 'type' | 'date' | 'reason'>): { input: FixedAssetEventInput } | Problem {
    const value = this.form.getRawValue();
    const asset = this.asset();
    let measure: Pick<FixedAssetEventInput, 'units' | 'costPortion' | 'fraction'>;
    if (value.partMeasure === 'units') {
      const units = Number(value.units);
      if (!given(value.units) || !(units > 0) || !(units < this.quantity())) {
        return { problem: 'fixed_assets.partial_disposal_units_invalid', params: { quantity: this.format.number(this.quantity(), '1.0-4') } };
      }
      measure = { units };
    } else if (value.partMeasure === 'cost') {
      const cost = Number(value.costPortion);
      if (!given(value.costPortion) || !(cost > 0) || (asset && !(Math.round(cost * 100) < Math.round(asset.cost * 100)))) {
        return { problem: 'fixed_assets.partial_disposal_cost_invalid', params: { cost: this.format.number(asset?.cost ?? 0, '1.2-2') } };
      }
      measure = { costPortion: cost };
    } else {
      const percent = Number(value.sharePercent);
      if (!given(value.sharePercent) || !(percent > 0) || !(percent < 100)) return { problem: 'fixed_assets.partial_disposal_fraction_invalid' };
      measure = { fraction: Math.round(percent * 1_000_000) / 100_000_000 };
    }
    const proceeds = given(value.proceeds) ? Number(value.proceeds) : 0;
    if (!(proceeds >= 0)) return { problem: 'fixed_assets.partial_disposal_proceeds_invalid' };
    return {
      input: {
        ...base,
        ...measure,
        proceeds,
        ...(proceeds > 0 && value.cashAccountId ? { cashAccountId: value.cashAccountId } : {}),
        ...(value.gainAccountId ? { gainAccountId: value.gainAccountId } : {}),
        ...(value.lossAccountId ? { lossAccountId: value.lossAccountId } : {}),
      },
    };
  }

  /** What it would record, from the server — the same computation saving it runs; then, if asked, what follows. */
  preview(then?: () => void): void {
    const stated = this.inputOf();
    if ('problem' in stated) {
      this.problems.set([{ message: stated.problem, params: stated.params }]);
      return;
    }
    this.problems.set([]);
    this.previewing.set(true);
    this.assets.previewEvent(this.id(), stated.input).subscribe({
      next: (assessment) => {
        this.assessment.set(assessment);
        this.previewing.set(false);
        then?.();
      },
      error: (error: unknown) => {
        this.assessment.set(null);
        this.previewing.set(false);
        this.problems.set([{ message: this.notifications.httpErrorMessage(error, 'fixed_assets.events.preview_failed') }]);
      },
    });
  }

  save(): void {
    const stated = this.inputOf();
    if ('problem' in stated) {
      this.problems.set([{ message: stated.problem, params: stated.params }]);
      return;
    }
    const assessment = this.assessment();
    if (stated.input.type === 'PARTIAL_DISPOSAL') {
      // Whether it leaves at a gain or a loss is the server's to work out: saving previews it first.
      if (!assessment) {
        this.preview(() => this.save());
        return;
      }
      const missing = partAccountsMissing(stated.input, assessment);
      if (missing.length) {
        this.problems.set(missing.map((message) => ({ message })));
        return;
      }
    } else if (assessment?.resultAccountRequired && !stated.input.counterAccountId) {
      // The preview said the result takes a part: its account is needed before saving.
      this.problems.set([{ message: resultAccountProblem(stated.input.type, assessment.resultChange) }]);
      return;
    }
    this.problems.set([]);
    this.saving.set(true);
    this.assets.recordEvent(this.id(), stated.input).subscribe({
      next: () => {
        this.saving.set(false);
        this.form.markAsPristine();
        this.tab?.markClean();
        this.notifications.showSuccess('fixed_assets.events.saved', { number: this.asset()?.number ?? '' });
        this.back();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.notifications.showHttpError(error, 'fixed_assets.events.save_failed');
      },
    });
  }

  back(): void {
    void this.router.navigateByUrl(this.organization.urlFor(`/accounting/fixed-assets/${this.id()}`));
  }
}

/** The accounts a part's leaving still needs, by what the preview found: the proceeds', and its gain's or loss'. */
export function partAccountsMissing(input: FixedAssetEventInput, assessment: FixedAssetEventAssessment): string[] {
  const missing: string[] = [];
  if ((input.proceeds ?? 0) > 0 && !input.cashAccountId) missing.push('fixed_assets.proceeds_account_required');
  const cents = Math.round(assessment.resultChange * 100);
  if (cents > 0 && !input.gainAccountId) missing.push('fixed_assets.gain_account_required');
  if (cents < 0 && !input.lossAccountId) missing.push('fixed_assets.loss_account_required');
  return missing;
}

/** What to say when the result's account is missing, by what the result takes. */
function resultAccountProblem(type: FixedAssetEventType, resultChange: number): string {
  if (type === 'IMPAIRMENT') return 'fixed_assets.impairment_loss_account_required';
  if (type === 'IMPAIRMENT_REVERSAL') return 'fixed_assets.reversal_income_account_required';
  return resultChange < 0 ? 'fixed_assets.revaluation_loss_account_required' : 'fixed_assets.revaluation_income_account_required';
}

function withoutDate(input: CapitalizationInput): Omit<CapitalizationInput, 'date'> {
  return {
    method: input.method,
    ...(input.vendorBillId ? { vendorBillId: input.vendorBillId } : {}),
    ...(input.journalEntryId ? { journalEntryId: input.journalEntryId } : {}),
    ...(input.offsetAccountId ? { offsetAccountId: input.offsetAccountId } : {}),
  };
}
