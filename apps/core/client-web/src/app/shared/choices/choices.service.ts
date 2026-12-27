import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  AccountChoice,
  AccountPurpose,
  AccountTypeCode,
  ChoicePage,
  PartyChoice,
  PartyPurpose,
  PersonChoice,
  ProductChoice,
  ProductPurpose,
} from '@virtex/shared/types';
import type { Observable } from 'rxjs';

import { environment } from '../../../environments/environment';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { type AskedChoices, RecordChoices, type RecordReading } from './record-choices';

/**
 * The lists of the company a field can choose from: the accounts of the chart, the products, the
 * customers, the suppliers and the people.
 *
 * Each is asked for what the choice is FOR, and the server answers with the ones that serve; the
 * same rule refuses the others on a save. No screen decides it, nor writes how an account reads.
 */
@Injectable({ providedIn: 'root' })
export class Choices {
  private readonly http = inject(HttpClient);
  private readonly locale = inject(LocaleStore);

  /** `narrowed` is read each time the list is asked for: what the field says by itself may change. */
  accounts(purpose: AccountPurpose, narrowed: () => NarrowedAccounts = () => ({})): RecordChoices<AccountChoice> {
    const wanted = (): Record<string, string> => {
      const { types, currency, role } = narrowed();
      return { purpose, ...(types && { types: types.join(',') }), ...(currency && { currency }), ...(role && { role }) };
    };
    return this.of('chart-of-accounts/choices', wanted, {
      label: (account) => `${account.code} — ${this.locale.nameOf(account.name)}`,
    });
  }

  products(purpose: ProductPurpose): RecordChoices<ProductChoice> {
    return this.of('inventory/choices', () => ({ purpose }), purpose === 'stock' ? ON_THE_SHELF : { label: (product) => product.name, detail: (product) => product.sku });
  }

  customers(purpose: PartyPurpose): RecordChoices<PartyChoice> {
    return this.of('customers/choices', () => ({ purpose }), PARTY);
  }

  suppliers(purpose: PartyPurpose): RecordChoices<PartyChoice> {
    return this.of('suppliers/choices', () => ({ purpose }), PARTY);
  }

  people(): RecordChoices<PersonChoice> {
    return this.of('workflow-engine/people/choices', () => ({}), { label: (person) => person.name, detail: (person) => person.email });
  }

  private of<TOption extends { readonly id: string }>(
    path: string,
    wanted: () => Record<string, string>,
    reading: Omit<RecordReading<TOption>, 'ask'>,
  ): RecordChoices<TOption> {
    return new RecordChoices({ ...reading, ask: (asked) => this.ask<TOption>(path, wanted(), asked) });
  }

  private ask<TOption>(path: string, wanted: Record<string, string>, asked: AskedChoices): Observable<ChoicePage<TOption>> {
    let params = new HttpParams({ fromObject: wanted });
    if ('ids' in asked) params = params.set('ids', asked.ids.join(','));
    else {
      params = params.set('limit', asked.limit);
      if (asked.search) params = params.set('search', asked.search);
    }
    return this.http.get<ChoicePage<TOption>>(`${environment.apiUrl}/${path}`, { params });
  }
}

/** What the field itself says about the accounts, besides what they are for. */
export interface NarrowedAccounts {
  readonly types?: readonly AccountTypeCode[];
  /** Only the ones that take entries in this currency. */
  readonly currency?: string | null;
  /** Only the one the chart marks for this part. */
  readonly role?: string;
}

/** Whoever counts or moves goods reads the code first, and in what unit. */
const ON_THE_SHELF: Omit<RecordReading<ProductChoice>, 'ask'> = {
  label: ({ sku, name, unitOfMeasure }) => `${sku ? `${sku} · ` : ''}${name}${unitOfMeasure ? ` (${unitOfMeasure})` : ''}`,
};

const PARTY: Omit<RecordReading<PartyChoice>, 'ask'> = { label: (party) => party.name, detail: (party) => party.taxId };
