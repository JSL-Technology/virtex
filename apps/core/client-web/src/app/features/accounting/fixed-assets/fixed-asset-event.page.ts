import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Observable, map } from 'rxjs';
import { TranslateModule, FORMAT_PIPES, LocaleStore, tenantToday } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { DraftShellComponent, DraftProblem } from '../../../shared/components/gestures';
import { VX_SELECT } from '../../../shared/components/select';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { VxAmountComponent } from '../../../shared/components/amount';
import { NotificationService } from '../../../core/services/notification';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { Account } from '../../../core/models/account.model';
import { CapitalizationInput, FixedAsset, FixedAssetEventAssessment, FixedAssetEventInput, FixedAssetEventType, FixedAssetsService } from '../data/fixed-assets.service';
import { CapitalizationFieldsComponent, capitalizationGroup, capitalizationOf } from './capitalization-fields.component';

const TYPES: readonly FixedAssetEventType[] = ['ADDITION', 'IMPAIRMENT', 'IMPAIRMENT_REVERSAL', 'REVALUATION'];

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
  private readonly locale = inject(LocaleStore);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  readonly id = input.required<string>();
  /** `?type=`: which event — an addition unless it names another. */
  readonly typeParam = input<string | undefined>(undefined, { alias: 'type' });

  readonly asset = signal<FixedAsset | null>(null);
  readonly assessment = signal<FixedAssetEventAssessment | null>(null);
  readonly previewing = signal(false);
  readonly saving = signal(false);
  readonly problems = signal<DraftProblem[]>([]);

  readonly form = this.fb.group({
    date: [tenantToday(), Validators.required],
    reason: ['', [Validators.required, Validators.maxLength(500)]],
    amount: this.fb.control<number | null>(null),
    lifeExtensionMonths: this.fb.control<number | null>(0),
    addToTaxBasis: [true],
    recoverableAmount: this.fb.control<number | null>(null),
    residualValue: this.fb.control<number | null>(null),
    counterAccountId: this.fb.control<string | null>(null),
    fairValue: this.fb.control<number | null>(null),
    usefulLifeMonths: this.fb.control<number | null>(null),
    valuer: ['', [Validators.maxLength(200)]],
    valuerIndependent: [false],
    capitalization: capitalizationGroup(this.fb),
  });

  readonly type = computed<FixedAssetEventType>(() => {
    const requested = this.typeParam();
    return TYPES.includes(requested as FixedAssetEventType) ? (requested as FixedAssetEventType) : 'ADDITION';
  });
  readonly titleKey = computed(() => `fixed_assets.events.title.${this.type().toLowerCase()}`);
  readonly subtitleKey = computed(() => `fixed_assets.events.subtitle.${this.type().toLowerCase()}`);
  /** An open tax book takes an addition into its basis unless told not to. */
  readonly hasTaxBook = computed(() => {
    const book = this.asset()?.taxBook;
    return !!book && !book.closedOn;
  });
  /** Carried at fair value since its latest revaluation: its surplus takes its share of a change first. */
  readonly revalued = computed(() => !!this.asset()?.revaluedOn);
  /** The carrying amount now: cost less depreciation and impairment. */
  readonly carrying = computed(() => {
    const asset = this.asset();
    return asset ? Math.round((asset.cost - asset.accumulatedDepreciation - (asset.accumulatedImpairment ?? 0)) * 100) / 100 : 0;
  });
  /** Whether the result's account is asked: always at cost; for a revalued asset, when the preview says it takes a part. */
  readonly counterShown = computed(() => {
    if (this.type() === 'ADDITION') return false;
    const assessment = this.assessment();
    if (this.type() === 'REVALUATION' || this.revalued()) return assessment?.resultAccountRequired === true;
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
  protected readonly resolveAccount = (id: string): Observable<Account> => this.accounts.getAccountById(id);
  protected readonly accountLabel = (account: Account): string => `${account.code} — ${this.locale.nameOf(account.name)}`;
  protected readonly accountId = (account: Account): string => account.id;

  /** The income statement side the result's part falls on. */
  private counterType(): 'EXPENSE' | 'REVENUE' {
    if (this.type() === 'IMPAIRMENT') return 'EXPENSE';
    if (this.type() === 'REVALUATION') {
      const fair = this.form.controls.fairValue.value;
      return fair !== null && fair !== undefined && Number(fair) < this.carrying() ? 'EXPENSE' : 'REVENUE';
    }
    return 'REVENUE';
  }

  ngOnInit(): void {
    this.assets.get(this.id()).subscribe({
      next: (asset) => {
        this.asset.set(asset);
        this.tab?.setTitle(asset.number);
      },
      error: (error: unknown) => this.notifications.showHttpError(error, 'fixed_assets.form.load_failed'),
    });
  }

  /** What the form states, as the server reads it — or what is missing from it. */
  inputOf(): { input: FixedAssetEventInput } | { problem: string } {
    const value = this.form.getRawValue();
    const base = { type: this.type(), date: value.date ?? '', reason: (value.reason ?? '').trim() };
    if (!base.reason) return { problem: 'fixed_assets.event_reason_required' };
    if (this.type() === 'ADDITION') {
      if (!(Number(value.amount) > 0)) return { problem: 'fixed_assets.addition_amount_required' };
      const capitalization = capitalizationOf(value.capitalization);
      if ('problem' in capitalization) return capitalization;
      return {
        input: {
          ...base,
          amount: Number(value.amount),
          lifeExtensionMonths: Math.max(0, Math.trunc(Number(value.lifeExtensionMonths ?? 0))),
          ...(this.hasTaxBook() ? { addToTaxBasis: value.addToTaxBasis !== false } : {}),
          // An event's posting is dated the event's day: the source, without a date of its own.
          capitalization: withoutDate(capitalization.input),
        },
      };
    }
    const residual = value.residualValue !== null && value.residualValue !== undefined && String(value.residualValue) !== '' ? { residualValue: Number(value.residualValue) } : {};
    const counter = value.counterAccountId ? { counterAccountId: value.counterAccountId } : {};
    if (this.type() === 'REVALUATION') {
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
      return { problem: this.type() === 'IMPAIRMENT' ? 'fixed_assets.impairment_loss_account_required' : 'fixed_assets.reversal_income_account_required' };
    }
    return {
      input: {
        ...base,
        recoverableAmount: Number(value.recoverableAmount),
        ...counter,
        ...(this.type() === 'IMPAIRMENT' ? residual : {}),
      },
    };
  }

  /** What it would record, from the server — the same computation saving it runs. */
  preview(): void {
    const stated = this.inputOf();
    if ('problem' in stated) {
      this.problems.set([{ message: stated.problem }]);
      return;
    }
    this.problems.set([]);
    this.previewing.set(true);
    this.assets.previewEvent(this.id(), stated.input).subscribe({
      next: (assessment) => {
        this.assessment.set(assessment);
        this.previewing.set(false);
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
      this.problems.set([{ message: stated.problem }]);
      return;
    }
    // The preview said the result takes a part: its account is needed before saving.
    const assessment = this.assessment();
    if (assessment?.resultAccountRequired && !stated.input.counterAccountId) {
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
