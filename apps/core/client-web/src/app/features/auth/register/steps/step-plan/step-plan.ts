import { Component, Input, effect, inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormGroup } from '@angular/forms';
import { TranslateService } from '@ngx-translate/core';
import { RouterModule } from '@angular/router';
import { LucideAngularModule, Rocket, Check, AlertCircle, Minus } from 'lucide-angular';
import { BillingService } from '../../../../../core/services/billing';
import { annualSavingPercent, formatPlanPrice, type PlanLimit } from '../../../../../core/models/plan.model';
import { CountryService } from '../../../../../core/services/country.service';
import { LanguageService } from '../../../../../core/services/language';
import { TranslateModule, translateOrLiteral } from '@virtex/shared/ui-i18n';
import { PlanLimitPipe } from '../../../../../shared/pipes/plan-limit.pipe';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import type { BillingPeriod } from '@virtex/shared/types';

interface DisplayPlan {
  id: string; // slug
  name: string;
  price: string;
  period: string;
  /** Present only when the plan can actually be billed annually. */
  annualPrice: string | null;
  annualSaving: number | null;
  description: string | undefined;
  limits: readonly PlanLimit[];
  recommended: boolean;
}

@Component({
  selector: 'app-step-plan',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslateModule,
    RouterModule,
    LucideAngularModule,
    PlanLimitPipe,
    ...VX_FORM_A11Y,
  ],
  templateUrl: './step-plan.html',
  styleUrls: ['./step-plan.scss']
})
export class StepPlan {
  @Input() group!: FormGroup;

  readonly RocketIcon = Rocket;
  readonly CheckIcon = Check;
  readonly MinusIcon = Minus;
  readonly AlertCircleIcon = AlertCircle;

  private billingService = inject(BillingService);
  private translate = inject(TranslateService);
  private countryService = inject(CountryService);
  private languageService = inject(LanguageService);

  constructor() {
    // Re-quote whenever the market changes. The catalogue is priced per country, so a plan card
    // rendered before the country was chosen is a price for a different market.
    effect(() => {
      const code = this.countryService.chosen()?.countryCode;
      if (code) this.billingService.loadPlans(code);
    });

    // Pre-select the plan the screen recommends, once the catalogue is in and only while nobody
    // has chosen (QA A-11). A choice the person made — or a plan they no longer see — is kept.
    effect(() => {
      const plans = this.plans();
      const control = this.group?.get('selectedPlanId');
      if (!control || plans.length === 0) return;
      const current = control.value as string;
      if (current && plans.some((p) => p.id === current)) return;
      const recommended = plans.find((p) => p.recommended) ?? plans[0];
      control.setValue(recommended.id);
    });
  }

  /** The language prefix for the legal links, which open in a new tab outside the wizard. */
  readonly lang = computed(() => this.languageService.currentLang());

  /** Real plans from the backend so prices/limits stay in sync with billing. */
  plans = computed<DisplayPlan[]>(() => {
    const list = this.billingService.plans();
    // "pro" is highlighted as recommended when present; otherwise the middle one.
    return list.map((p, i) => ({
      id: p.slug,
      name: p.name,
      // Formatted from the currency the server quoted, in the user's locale. It used to be
      // `$` + amount/100 regardless of market, so a Colombian saw "$49" and was billed in pesos,
      // and a Chilean price would have been shown a hundred times too small.
      price: formatPlanPrice(p, this.localeFor(p.currency), this.billingPeriod()),
      period:
        this.billingPeriod() === 'annual'
          ? 'register.steps.plan.per_year'
          : 'register.steps.plan.per_month',
      annualPrice: p.annualBillingAvailable
        ? formatPlanPrice(p, this.localeFor(p.currency), 'annual')
        : null,
      annualSaving: annualSavingPercent(p),
      description: p.description,
      limits: p.limits ?? [],
      recommended: p.slug === 'pro' || (list.length === 3 && i === 1 && !list.some(x => x.slug === 'pro')),
    }));
  });

  protected readonly plansRead = this.billingService.plansRead;

  /** BCP 47 tag for formatting: the country's own locale where known, else the UI language. */
  private localeFor(currency: string): string {
    const config = this.countryService.chosen();
    if (config?.currency === currency && config.locale) return config.locale;
    return this.languageService.currentLang() ?? 'es';
  }

  /**
   * The server sends the description as a key; a plan row seeded before that change still carries a
   * Spanish sentence, printed as it stands rather than as a raw key.
   */
  planDescription(description: string): string {
    return translateOrLiteral(this.translate, description, {}, description);
  }

  retry(): void {
    this.plansRead.load();
  }

  selectPlan(planId: string) {
    this.group.patchValue({ selectedPlanId: planId });
  }

  isSelected(planId: string) {
    return this.group.get('selectedPlanId')?.value === planId;
  }

  /**
   * Whether annual billing can be offered at all.
   *
   * Only when EVERY plan has it: a toggle that silently changes what some cards mean is worse
   * than no toggle, and the server refuses a period a plan has no Stripe Price for.
   */
  readonly annualAvailable = computed(
    () =>
      this.billingService.plans().length > 0 &&
      this.billingService.plans().every((p) => p.annualBillingAvailable),
  );

  /**
   * Read as a getter, not a `computed`: `group` is a plain `@Input`, not a signal, so a computed
   * over it would capture the first value and never recompute.
   */
  billingPeriod(): BillingPeriod {
    return (this.group?.get('billingPeriod')?.value as BillingPeriod) ?? 'monthly';
  }

  setBillingPeriod(period: BillingPeriod): void {
    this.group.patchValue({ billingPeriod: period });
  }
}
