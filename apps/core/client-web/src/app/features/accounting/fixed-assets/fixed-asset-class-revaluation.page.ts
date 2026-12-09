import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormArray, FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Observable, forkJoin, map } from 'rxjs';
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
import { disposalResultAccounts } from '../../../core/services/account-selection';
import { Account } from '../../../core/models/account.model';
import {
  ClassMember,
  ClassRevaluationAssessment,
  ClassRevaluationInput,
  FixedAssetCategory,
  FixedAssetEventAssessment,
  FixedAssetsService,
} from '../data/fixed-assets.service';

/** One asset's line: its fair value, and what may be revised with it. */
type MemberLine = FormGroup<{
  assetId: FormControl<string>;
  fairValue: FormControl<number | null>;
  residualValue: FormControl<number | null>;
  usefulLifeMonths: FormControl<number | null>;
}>;

/**
 * A class revalued whole (IAS 16.36; audit 2026-11-07, FINB-16): every asset of it in use, each at
 * its fair value, on one day — all of them or none. What each will record — the change, what the
 * surplus and the result take — is worked out by the server, the way recording it does, before it
 * is saved; an asset whose change reaches the result needs the account for its direction.
 */
@Component({
  selector: 'app-fixed-asset-class-revaluation-page',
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
  ],
  templateUrl: './fixed-asset-class-revaluation.page.html',
  styleUrls: ['../../../shared/styles/document-form.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FixedAssetClassRevaluationPage implements OnInit {
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly router = inject(Router);
  private readonly assets = inject(FixedAssetsService);
  private readonly accounts = inject(ChartOfAccountsApiService);
  private readonly locale = inject(LocaleStore);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  /** The category: the class revalued. */
  readonly id = input.required<string>();

  readonly category = signal<FixedAssetCategory | null>(null);
  readonly members = signal<ClassMember[]>([]);
  readonly assessment = signal<ClassRevaluationAssessment | null>(null);
  readonly loading = signal(true);
  readonly previewing = signal(false);
  readonly saving = signal(false);
  readonly problems = signal<DraftProblem[]>([]);

  readonly form = this.fb.group({
    date: [tenantToday(), Validators.required],
    reason: ['', [Validators.required, Validators.maxLength(500)]],
    valuer: ['', [Validators.maxLength(200)]],
    valuerIndependent: [false],
    gainAccountId: this.fb.control<string | null>(null),
    lossAccountId: this.fb.control<string | null>(null),
    lines: this.fb.array<MemberLine>([]),
  });

  /** The class is carried at fair value: only then is it revalued. */
  readonly revaluationModel = computed(() => this.category()?.measurementModel === 'REVALUATION');
  /** What the preview found, asset by asset, by its id. */
  readonly assessed = computed(() => new Map((this.assessment()?.assets ?? []).map((row) => [row.id, row.assessment])));

  protected readonly searchGainAccounts = (query: string, limit: number): Observable<Account[]> =>
    this.accounts.searchAccounts(query, limit).pipe(map((list) => disposalResultAccounts(list ?? [], 'gain')));
  protected readonly searchLossAccounts = (query: string, limit: number): Observable<Account[]> =>
    this.accounts.searchAccounts(query, limit).pipe(map((list) => disposalResultAccounts(list ?? [], 'loss')));
  protected readonly resolveAccount = (id: string): Observable<Account> => this.accounts.getAccountById(id);
  protected readonly accountLabel = (account: Account): string => `${account.code} — ${this.locale.nameOf(account.name)}`;
  protected readonly accountId = (account: Account): string => account.id;

  get lines(): FormArray<MemberLine> {
    return this.form.controls.lines;
  }

  ngOnInit(): void {
    forkJoin({ category: this.assets.getCategory(this.id()), members: this.assets.classMembers(this.id()) }).subscribe({
      next: ({ category, members }) => {
        this.category.set(category);
        this.members.set(members);
        this.tab?.setTitle(category.code);
        for (const member of members) {
          this.lines.push(
            this.fb.group({
              assetId: this.fb.control(member.id),
              fairValue: this.fb.control<number | null>(null, [Validators.required, Validators.min(0)]),
              residualValue: this.fb.control<number | null>(null, [Validators.min(0)]),
              usefulLifeMonths: this.fb.control<number | null>(null, [Validators.min(1), Validators.max(1200)]),
            }),
          );
        }
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.notifications.showHttpError(error, 'fixed_assets.class_revaluation.load_failed');
      },
    });
  }

  /** The preview of one asset, once the server has worked it out. */
  assessmentOf(assetId: string): FixedAssetEventAssessment | null {
    return this.assessed().get(assetId) ?? null;
  }

  /** What the form states, as the server reads it — or what is missing from it. */
  inputOf(): { input: ClassRevaluationInput } | { problem: string } {
    const value = this.form.getRawValue();
    const reason = (value.reason ?? '').trim();
    if (!reason) return { problem: 'fixed_assets.event_reason_required' };
    if (value.lines.length === 0) return { problem: 'fixed_assets.class_revaluation_empty' };
    const assets: ClassRevaluationInput['assets'] = [];
    for (const line of value.lines) {
      if (line.fairValue === null || String(line.fairValue) === '' || !(Number(line.fairValue) >= 0)) return { problem: 'fixed_assets.class_revaluation.fair_value_each' };
      const life = line.usefulLifeMonths !== null && String(line.usefulLifeMonths) !== '' ? Math.trunc(Number(line.usefulLifeMonths)) : null;
      if (life !== null && !(life >= 1)) return { problem: 'fixed_assets.revaluation_life_invalid' };
      assets.push({
        assetId: line.assetId,
        fairValue: Number(line.fairValue),
        ...(line.residualValue !== null && String(line.residualValue) !== '' ? { residualValue: Number(line.residualValue) } : {}),
        ...(life !== null ? { usefulLifeMonths: life } : {}),
      });
    }
    return {
      input: {
        date: value.date,
        reason,
        ...((value.valuer ?? '').trim() ? { valuer: (value.valuer ?? '').trim() } : {}),
        valuerIndependent: value.valuerIndependent === true,
        ...(value.gainAccountId ? { gainAccountId: value.gainAccountId } : {}),
        ...(value.lossAccountId ? { lossAccountId: value.lossAccountId } : {}),
        assets,
      },
    };
  }

  preview(): void {
    const stated = this.inputOf();
    if ('problem' in stated) {
      this.problems.set([{ message: stated.problem }]);
      return;
    }
    this.problems.set([]);
    this.previewing.set(true);
    this.assets.previewClassRevaluation(this.id(), stated.input).subscribe({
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
    const assessment = this.assessment();
    if (assessment?.gainAccountRequired && !stated.input.gainAccountId) {
      this.problems.set([{ message: 'fixed_assets.revaluation_income_account_required' }]);
      return;
    }
    if (assessment?.lossAccountRequired && !stated.input.lossAccountId) {
      this.problems.set([{ message: 'fixed_assets.revaluation_loss_account_required' }]);
      return;
    }
    this.problems.set([]);
    this.saving.set(true);
    this.assets.revalueClass(this.id(), stated.input).subscribe({
      next: (events) => {
        this.saving.set(false);
        this.form.markAsPristine();
        this.tab?.markClean();
        this.notifications.showSuccess('fixed_assets.class_revaluation.saved', { count: events.length, code: this.category()?.code ?? '' });
        this.back();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.notifications.showHttpError(error, 'fixed_assets.events.save_failed');
      },
    });
  }

  back(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/accounting/fixed-assets/categories'));
  }
}
