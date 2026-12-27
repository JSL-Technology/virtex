/**
 * Which records a field offers to choose from, and which ones a save accepts.
 *
 * Thirty-three fields asked for a page of accounts, products, customers or suppliers and threw away
 * the ones that did not serve: a supplier's bill offered eight of the thirteen accounts it could be
 * charged to, and the server took any other through the API. The two rules said different things in
 * four places, and one question had eighteen messages (audit 2026-12-27, FU-47).
 *
 * Caught, on the web: a source of options written outside `shared/choices`, one of the four lists
 * asked for on its own, and the state of an account looked at to offer it. On the server: that state,
 * or whether a supplier is blocked, decided outside the owner.
 */
const API = 'apps/backend/api/src/app';
const WEB = 'apps/core/client-web/src/app';
const ACCOUNTING = 'in the Accounting work';

export const rule = {
  id: 'choices',
  owner: 'accountServes or assertAccountsServe (contracts/accounting/account-purposes)',
  roots: [API, WEB],
  extensions: ['.ts', '.html'],
  outside: [
    /\/shared\/(?:choices|components\/select)\//,
    /\/contracts\/accounting\/account-purposes\.ts$/,
    // The chart itself: what an account is, not whether it serves.
    /\/chart-of-accounts\//,
    /\/accounting\/(?:account-form\/|state\/chart-of-accounts\.state\.ts$)/,
    /\/localization\/|\/database\/|\/entities\//,
    /\/suppliers\/contracts\/open-supplier\.ts$/,
  ],
  pending: {
    [`${API}/accounting/inflation-adjustment.service.ts`]: ACCOUNTING,
    [`${API}/dimensions/dimensions.service.ts`]: ACCOUNTING,
    [`${API}/fixed-assets/capitalization.service.ts`]: ACCOUNTING,
    [`${API}/intercompany/intercompany.service.ts`]: ACCOUNTING,
    [`${API}/journal-entries/journal-entries.service.ts`]: ACCOUNTING,
    [`${API}/journal-entries/journal-entry-import.service.ts`]: ACCOUNTING,
    [`${API}/journal-entries/opening-balances-data-transfer.provider.ts`]: ACCOUNTING,
    [`${API}/journal-entries/stored-lines.ts`]: ACCOUNTING,
    [`${API}/reconciliation/reconciliation.service.ts`]: ACCOUNTING,
  },
  *find({ path, code }) {
    if (path.startsWith(WEB)) {
      for (const match of code.matchAll(/\bVxSelectSource\s*</g)) {
        yield { at: match.index, what: 'writes a source of options', use: 'Choices, or a RecordChoices for a list of its own' };
      }
      for (const match of code.matchAll(/[/'"`](?:chart-of-accounts|inventory|customers|suppliers|people)\/choices\b/g)) {
        yield { at: match.index, what: 'asks for a list to choose from', use: 'Choices' };
      }
      for (const match of code.matchAll(/\b\w+\.(?:isPostable|isBlockedForPosting)\b/g)) {
        yield { at: match.index, what: 'decides which accounts to offer', use: 'Choices, which asks the server for the ones that serve' };
      }
      return;
    }
    for (const match of code.matchAll(/!\s*\w+\.isPostable\b|\.isBlockedForPosting\b|\b\w+\."?isPostable"?\s+AND\b|\bAND\s+\w+\."isPostable"/g)) {
      yield { at: match.index, what: 'decides whether an account serves' };
    }
    for (const match of code.matchAll(/[!=]==\s*SupplierStatus\.(?:BLOCKED|ACTIVE)\b/g)) {
      if (path.endsWith('/suppliers/suppliers.service.ts')) continue; // Where a supplier is blocked and unblocked.
      yield { at: match.index, what: 'decides whether a supplier takes new documents', use: 'isSupplierOpen, supplierIsOpen or assertSuppliersOpen (suppliers/contracts/open-supplier)' };
    }
  },
};
