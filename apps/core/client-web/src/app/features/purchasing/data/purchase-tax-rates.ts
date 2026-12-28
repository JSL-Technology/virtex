import { Signal, computed, inject } from '@angular/core';
import { FormatService, LocaleStore } from '@virtex/shared/ui-i18n';
import { TranslateService } from '@ngx-translate/core';
import { isIsoDate } from '@virtex/shared/formats';
import { isAmongRates } from '@virtex/shared/money';
import { EMPTY } from 'rxjs';
import { refreshable } from '../../../core/http/reads/refreshable';
import { PurchasingService } from './purchasing.service';

/** The purchase whose lines ask for a rate, as its form has it so far. */
export interface PurchaseTaxFacts {
  date: string | null | undefined;
  supplierId: string | null | undefined;
}

export interface PurchaseTaxRatesRead {
  /** What each line offers. */
  readonly rates: Signal<number[]>;
  /** What a line that states none carries, in words: its product's, or «la habitual (18 %)». */
  unstated(ofProduct?: boolean): string;
  /** Its date or its supplier may have moved: asks again, if they did. */
  follow(): void;
  /** What a line carries when nobody says: `ofProduct` is the rate of its product, if it has one. */
  usualFor(ofProduct: number | null): number | null;
}

/**
 * The rates of a purchase: those in force on its day, and none from a supplier abroad. An order, a
 * quotation and an agreement ask the same (audit of 27-dic-2026, FU-44).
 *
 * `moved` runs with each answer, given what a line used to carry when nobody said.
 */
export function purchaseTaxRates(facts: () => PurchaseTaxFacts, moved: (before: PurchaseTaxRatesRead['usualFor']) => void = () => undefined): PurchaseTaxRatesRead {
  const purchasing = inject(PurchasingService);
  const translate = inject(TranslateService);
  const format = inject(FormatService);
  const locale = inject(LocaleStore);
  let asked = '';
  let usualFor: PurchaseTaxRatesRead['usualFor'] = () => null;

  const read = refreshable(
    () => {
      const { date, supplierId } = facts();
      return isIsoDate(date) ? purchasing.taxRates({ date, ...(supplierId ? { supplierId } : {}) }) : EMPTY;
    },
    {
      answered: ({ taxRates, usualTaxRate }) => {
        const before = usualFor;
        usualFor = (ofProduct) => {
          const itsOwn = ofProduct !== null && usualTaxRate !== 0 && (taxRates.length === 0 || isAmongRates(taxRates, ofProduct));
          return itsOwn ? ofProduct : usualTaxRate;
        };
        moved(before);
      },
    },
  );

  return {
    rates: computed(() => read.value()?.taxRates ?? []),
    unstated: (ofProduct = false) => {
      locale.language();
      const usual = read.value()?.usualTaxRate ?? null;
      if (ofProduct && usual !== 0) return translate.instant('purchasing.tax_rate_of_product');
      return usual === null ? translate.instant('purchasing.tax_rate_usual') : translate.instant('purchasing.tax_rate_usual_is', { rate: format.percent(usual) });
    },
    follow: () => {
      const { date, supplierId } = facts();
      const question = `${date ?? ''}|${supplierId ?? ''}`;
      if (question === asked || !isIsoDate(date)) return;
      asked = question;
      read.loadSoon();
    },
    usualFor: (ofProduct) => usualFor(ofProduct),
  };
}
