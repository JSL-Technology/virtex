import type { Provider } from '@angular/core';
import type { AccountChoice, PartyChoice, PersonChoice, ProductChoice } from '@virtex/shared/types';
import { of } from 'rxjs';

import { type AskedChoices, Choices, type NarrowedAccounts, RecordChoices } from '../app/shared/choices';

interface CompanyLists {
  readonly accounts?: readonly AccountChoice[];
  readonly products?: readonly ProductChoice[];
  readonly customers?: readonly PartyChoice[];
  readonly suppliers?: readonly PartyChoice[];
  readonly people?: readonly PersonChoice[];
}

/** One question a page asked: which list, what for, and what it narrowed it to. */
export interface AskedList {
  readonly list: keyof CompanyLists;
  readonly purpose: string | null;
  readonly narrowed: NarrowedAccounts;
  readonly asked: AskedChoices;
}

const ACCOUNT: Omit<AccountChoice, 'id'> = { code: '5101', name: { es: 'Compras' }, type: 'EXPENSE', currency: null };
const PRODUCT: Omit<ProductChoice, 'id'> = {
  sku: null,
  name: 'QA producto',
  kind: 'GOOD',
  price: 0,
  cost: 0,
  taxTreatment: 'TAXED',
  taxRate: 0.18,
  stock: 0,
  unitOfMeasure: 'UND',
  purchaseUnitOfMeasure: null,
  salesUnitOfMeasure: null,
  trackingMethod: 'NONE',
  tracksExpiry: false,
  withdrawn: false,
};
const PARTY: Omit<PartyChoice, 'id'> = { name: 'QA tercero', taxId: null, paymentTermDays: null };

export const accountChoice = (id: string, of: Partial<AccountChoice> = {}): AccountChoice => ({ id, ...ACCOUNT, ...of });
export const productChoice = (id: string, of: Partial<ProductChoice> = {}): ProductChoice => ({ id, ...PRODUCT, ...of });
export const partyChoice = (id: string, of: Partial<PartyChoice> = {}): PartyChoice => ({ id, ...PARTY, ...of });

/**
 * The company's lists, answered from memory with the real `RecordChoices`.
 *
 * Which records serve for a purpose is the server's answer and has its own tests there; what a page
 * is held to is asking for the right list, for the right purpose. `asked` keeps those questions.
 */
export class ChoicesDouble implements Pick<Choices, 'accounts' | 'products' | 'customers' | 'suppliers' | 'people'> {
  readonly asked: AskedList[] = [];

  constructor(readonly lists: CompanyLists = {}) {}

  accounts(purpose: string, narrowed: () => NarrowedAccounts = () => ({})): RecordChoices<AccountChoice> {
    return this.of('accounts', purpose, (account) => `${account.code} — ${Object.values(account.name as Record<string, string>)[0]}`, narrowed);
  }

  products(purpose: string): RecordChoices<ProductChoice> {
    return this.of('products', purpose, (product) => product.name);
  }

  customers(purpose: string): RecordChoices<PartyChoice> {
    return this.of('customers', purpose, (party) => party.name);
  }

  suppliers(purpose: string): RecordChoices<PartyChoice> {
    return this.of('suppliers', purpose, (party) => party.name);
  }

  people(): RecordChoices<PersonChoice> {
    return this.of('people', null, (person) => person.name);
  }

  private of<TOption extends { readonly id: string }>(
    list: keyof CompanyLists,
    purpose: string | null,
    label: (option: TOption) => string,
    narrowed: () => NarrowedAccounts = () => ({}),
  ): RecordChoices<TOption> {
    return new RecordChoices<TOption>({
      label,
      ask: (asked) => {
        this.asked.push({ list, purpose, narrowed: narrowed(), asked });
        const all = (this.lists[list] ?? []) as unknown as readonly TOption[];
        const rows = 'ids' in asked ? all.filter(({ id }) => asked.ids.includes(id)) : all.slice(0, asked.limit);
        return of({ rows, more: !('ids' in asked) && all.length > rows.length });
      },
    });
  }
}

/** For the pages whose test is about something else, and for those that look at what was asked. */
export function provideChoices(choices: ChoicesDouble | CompanyLists = {}): Provider {
  return { provide: Choices, useValue: choices instanceof ChoicesDouble ? choices : new ChoicesDouble(choices) };
}
