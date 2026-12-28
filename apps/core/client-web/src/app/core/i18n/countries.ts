import { Injectable, computed, inject } from '@angular/core';
import { ISO_COUNTRY_CODES } from '@virtex/shared/formats';
import { placeName, regionNames, type Place } from '@virtex/shared/types';
import { FormatService, LocaleStore } from '@virtex/shared/ui-i18n';

/** A country as a picker shows it: the stored code, and the name the reader sees. */
export interface CountryOption {
  code: string;
  name: string;
}

/**
 * Country names, in the reader's language, from the platform.
 *
 * ## Why this exists
 *
 * The customer form offered two countries — the Dominican Republic and the United States —
 * written as two `<option>` elements in the template. The product provisions nineteen markets and
 * a tenant in any of them sells to customers anywhere, so a customer in Spain could not be
 * recorded as being in Spain.
 *
 * The obvious fix is a list of countries with a name per language. `Intl.DisplayNames` is the same
 * data, already on the device, already in every language the browser has, and already correct
 * about the ones that changed name — so the list here is codes, and the names come from CLDR.
 *
 * The tenant-registration form is deliberately NOT this list: a tenant may only be registered in a
 * country the product has a fiscal adapter for, and `CountryService.getSupportedCountries()`
 * answers that question. Which countries you may SELL TO and which you may BE are different
 * questions with different answers.
 */
@Injectable({ providedIn: 'root' })
export class CountryNamesService {
  private readonly store = inject(LocaleStore);
  private readonly format = inject(FormatService);

  /**
   * Every country, named in the reader's language, sorted as that language sorts.
   *
   * Sorted by the one comparison the product has (`FormatService.comparator`), so «Åland» is where
   * a reader of that language looks for it.
   */
  readonly options = computed<CountryOption[]>(() => {
    const display = this.display();
    const byName = this.format.comparator();

    return ISO_COUNTRY_CODES.map((code) => ({ code, name: display(code) })).sort((a, b) =>
      byName(a.name, b.name),
    );
  });

  /** Made once per language: a list names a country in every row, at every change on screen. */
  private readonly display = computed(() => regionNames(this.store.locale()));

  /** One country's name, for showing a stored code outside a picker. What is not a code is shown as it is. */
  nameOf(code: string | null | undefined): string {
    if (!code) return '';
    return this.display()(code);
  }

  /** «Madrid, España», for a record that keeps where something happened. */
  placeOf(place: Partial<Place>): string {
    return placeName(place, this.display());
  }
}
