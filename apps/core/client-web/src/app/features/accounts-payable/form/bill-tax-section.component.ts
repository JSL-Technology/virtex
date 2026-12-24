import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { FORMAT_PIPES, TranslateModule, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { BillQuoteStore } from './bill-quote.store';

/**
 * The tax and the withholdings of a supplier bill: what they are, where they come from, and how to
 * say they are something else.
 *
 * Both used to be empty boxes in a folded section. Whoever entered the bill had to know that a
 * natural person's fees withhold all of the tax and 15 % of the income, work both out and type
 * them; leaving them empty sent zeros, which the server refused (QA-10, QA-11). Now the section
 * states the figures with the norm behind each, and typing one over is a decision with its reason.
 */
@Component({
  selector: 'app-bill-tax-section',
  standalone: true,
  imports: [CanOpenDirective, ReactiveFormsModule, RouterLink, TranslateModule, VxNumberInputDirective, ...FORMAT_PIPES, ...VX_FORM_A11Y],
  templateUrl: './bill-tax-section.component.html',
  styleUrls: ['./bill-tax-section.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillTaxSectionComponent {
  protected readonly quotes = inject(BillQuoteStore);
  private readonly countryPack = inject(CountryPackService);

  /** The bill's form; the section edits its tax and withholding controls. */
  readonly form = input.required<FormGroup>();
  /** The tax is one typed figure, instead of what the lines' rates add up to. */
  readonly taxTyped = input.required<boolean>();
  /** The person took the tax over from the lines. */
  readonly taxStated = input.required<boolean>();
  /** The person took the withholding over from the regimes. */
  readonly withholdingStated = input.required<boolean>();
  /** Some line says its rate: there is a computed tax to go back to. */
  readonly ratedLines = input.required<boolean>();
  /** The company issues the document: it declares each line's tax and no other levy. */
  readonly companyIssued = input.required<boolean>();
  readonly supplierId = input<string | null>(null);
  /** A figure of the folded part was filled from a document: show it. */
  readonly expanded = input(false);

  protected readonly withholdingApplies = this.countryPack.withholding;
  protected readonly quote = this.quotes.quote;
  protected readonly showOther = signal(false);

  protected readonly taxProblems = computed(() => this.problemsOf('taxAmount'));
  protected readonly costProblems = computed(() => this.problemsOf('taxToCost'));
  /** Unfolded by whoever is entering the bill, or by a refused figure in it: that cannot stay out of sight. */
  protected readonly otherShown = computed(() => this.showOther() || this.costProblems().length > 0);
  /** The company's own tax regime credits none of this tax: the server says so, and there is nothing to state. */
  protected readonly allCost = computed(() => this.quote()?.creditsPurchaseTax === false);
  protected readonly withholdingProblems = computed(() => this.problemsOf('withholding'));

  /** What applies, tax and income apart, each with the regimes it adds up. */
  protected readonly withheldByKind = computed(() => {
    const quote = this.quote();
    if (!quote) return [];
    return [
      {
        labelKey: 'accounts_payable.form.tax_withheld',
        sourceKey: 'accounts_payable.form.withholding_of_tax',
        amount: quote.suggested.taxWithheld,
        regimes: quote.regimes.filter((regime) => regime.kind === 'VAT'),
      },
      {
        labelKey: 'accounts_payable.form.income_tax_withheld',
        sourceKey: 'accounts_payable.form.withholding_of_income',
        amount: quote.suggested.incomeTaxWithheld,
        regimes: quote.regimes.filter((regime) => regime.kind === 'INCOME'),
      },
    ].filter((withheld) => withheld.regimes.length > 0);
  });

  constructor() {
    effect(() => {
      if (this.expanded()) this.showOther.set(true);
    });
  }

  private problemsOf(field: string) {
    return this.quotes.fresh() ? (this.quote()?.problems ?? []).filter((problem) => problem.field === field) : [];
  }

  /** Take the tax over, starting from what the lines produce. */
  protected adjustTax(): void {
    this.form().patchValue({ taxStated: true, taxAmount: this.quote()?.computedTaxAmount ?? this.quote()?.taxAmount ?? 0 });
  }

  protected useLinesTax(): void {
    this.form().patchValue({ taxStated: false, taxAmount: null, taxOverrideReason: '' });
  }

  /** Take the withholding over, starting from what applies. */
  protected adjustWithholding(): void {
    const suggested = this.quote()?.suggested;
    this.form().patchValue({
      withholdingStated: true,
      taxWithheld: suggested?.taxWithheld ?? 0,
      incomeTaxWithheld: suggested?.incomeTaxWithheld ?? 0,
    });
  }

  protected useRegimes(): void {
    this.form().patchValue({ withholdingStated: false, taxWithheld: null, incomeTaxWithheld: null, withholdingOverrideReason: '' });
  }
}
