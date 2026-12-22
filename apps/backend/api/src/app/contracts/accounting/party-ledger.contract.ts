import { fromCents, toCents } from '../../common/money';
import type { EntityManager } from 'typeorm';
import type { DocumentType } from '@virtex/shared/types';
import { LEDGER_STATUSES_SQL } from './ledger-statuses.contract';

/**
 * What the general ledger holds of each customer and each supplier (audit 2026-12-21, C-08).
 *
 * A subledger is built from its documents and the ledger from its entries. An entry a person wrote on
 * receivables — an opening balance, an audit adjustment, a write-off — is no document, so it reached
 * the ledger and never the customer's statement or the ageing, and the two disagreed for good. Every
 * line on a control account says whose it is; these queries are how receivables and payables read
 * them, so both state the lines no document of theirs explains and both can be tied to the ledger.
 */
export type LedgerParty = 'customer' | 'supplier';

interface Subledger {
  table: string;
  name: string;
  /** Positive is what is owed: by the customer, to the supplier. */
  sign: 1 | -1;
  controlled: string;
  /** Money held for the party against no document: part of what is owed, not of what is ageing. */
  advances: string;
  /** What the subledger states from its own documents, and the revaluation of them at the close. */
  documents: readonly DocumentType[];
}

const SUBLEDGERS: Readonly<Record<LedgerParty, Subledger>> = {
  customer: {
    table: 'customers',
    name: 'companyName',
    sign: 1,
    controlled: `(a."system_role" IN ('ACCOUNTS_RECEIVABLE', 'CUSTOMER_ADVANCES')
      OR a."id" IN (s."default_accounts_receivable_id", s."default_customer_advances_account_id"))`,
    advances: `(a."system_role" = 'CUSTOMER_ADVANCES' OR a."id" = s."default_customer_advances_account_id")`,
    documents: ['SALES_INVOICE', 'CUSTOMER_PAYMENT', 'ACCOUNTING_PERIOD'],
  },
  supplier: {
    table: 'suppliers',
    name: 'name',
    sign: -1,
    controlled: `(a."system_role" = 'ACCOUNTS_PAYABLE' OR a."id" = s."default_accounts_payable_id")`,
    advances: 'false',
    documents: ['VENDOR_BILL', 'VENDOR_PAYMENT', 'VENDOR_DEBIT_NOTE', 'ACCOUNTING_PERIOD'],
  },
};

/**
 * Every line on the party's control accounts, with `$1` for the organisation: `date`, `entry_id`,
 * `reference`, `party_id`, `amount` as owed in `currency_code` — the document's, which no revaluation
 * moves — `books_amount`, `is_advance` and `by_document`.
 */
export function partyLinesSql(party: LedgerParty): string {
  const { sign, controlled, advances, documents } = SUBLEDGERS[party];
  return `
    SELECT e."date", e."id" AS entry_id, e."entry_number" AS reference, l."${party}_id" AS party_id,
           upper(COALESCE(l."currency_code", s."base_currency")) AS currency_code,
           ${sign} * CASE WHEN upper(COALESCE(l."currency_code", s."base_currency")) = upper(s."base_currency")
                          THEN l."debit" - l."credit"
                          ELSE COALESCE(l."foreign_currency_debit", 0) - COALESCE(l."foreign_currency_credit", 0) END AS amount,
           ${sign} * (l."debit" - l."credit") AS books_amount,
           ${advances} AS is_advance,
           COALESCE(e."source_type" IN (${documents.map((type) => `'${type}'`).join(', ')}), false) AS by_document,
           e."reverses_entry_id"
      FROM "journal_entries" e
      JOIN "ledgers" g ON g."id" = e."ledger_id" AND g."is_default"
      JOIN "journal_entry_lines" l ON l."journal_entry_id" = e."id"
      JOIN "accounts" a ON a."id" = l."account_id"
      JOIN "organization_settings" s ON s."organization_id" = e."organization_id"
     WHERE e."organization_id" = $1 AND e."status" IN ${LEDGER_STATUSES_SQL} AND ${controlled}`;
}

/** The lines of a party that no document of the subledger states, as its statement lists movements. */
export function partyEntriesSql(party: LedgerParty): string {
  return `
    SELECT date, 'journal_entry' AS kind, entry_id AS document_id, reference, SUM(amount) AS amount, currency_code, party_id
      FROM (${partyLinesSql(party)}) lines
     WHERE NOT by_document AND party_id IS NOT NULL
     GROUP BY entry_id, date, reference, currency_code, party_id
    HAVING SUM(amount) <> 0`;
}

export interface OpenPartyEntry {
  partyId: string;
  partyName: string;
  date: string;
  currencyCode: string;
  /** What it adds to what is owed, in `currencyCode`. */
  amount: number;
  /** The same, as the books hold it. */
  booksAmount: number;
}

/**
 * The entries still standing on `asOf` that the ageing must carry beside the documents. An entry and
 * its reversal are neither: together they are nothing, and apart they would age in different columns.
 */
export async function openPartyEntries(
  manager: EntityManager,
  organizationId: string,
  party: LedgerParty,
  asOf: string,
): Promise<OpenPartyEntry[]> {
  const { table, name } = SUBLEDGERS[party];
  const rows = await manager.query<Array<Record<'party_id' | 'party_name' | 'date' | 'currency_code' | 'amount' | 'books_amount', string>>>(
    `SELECT lines.party_id, p."${name}" AS party_name, to_char(lines.date, 'YYYY-MM-DD') AS date, lines.currency_code,
            SUM(lines.amount) AS amount, SUM(lines.books_amount) AS books_amount
       FROM (${partyLinesSql(party)}) lines
       JOIN "${table}" p ON p."id" = lines.party_id
      WHERE NOT lines.by_document AND NOT lines.is_advance AND lines.date <= $2 AND lines.reverses_entry_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM "journal_entries" r
                         WHERE r."reverses_entry_id" = lines.entry_id AND r."date" <= $2 AND r."status" IN ${LEDGER_STATUSES_SQL})
      GROUP BY lines.entry_id, lines.party_id, p."${name}", lines.date, lines.currency_code
     HAVING SUM(lines.books_amount) <> 0`,
    [organizationId, asOf],
  );
  return rows.map((row) => ({
    partyId: row.party_id,
    partyName: row.party_name ?? row.party_id,
    date: row.date,
    currencyCode: row.currency_code,
    amount: Number(row.amount),
    booksAmount: Number(row.books_amount),
  }));
}

export interface PartyTieOutLine {
  /** `null`: lines on the control account that name nobody. */
  partyId: string | null;
  partyName: string | null;
  currencyCode: string;
  /** What the documents, and the entries stated beside them, say is owed. */
  subledger: number;
  /** What the control accounts say. */
  ledger: number;
  difference: number;
}

export interface PartyTieOut {
  asOf: string;
  /** One per currency. */
  totals: Array<Omit<PartyTieOutLine, 'partyId' | 'partyName'>>;
  /** Only whoever does not tie, largest difference first. */
  gaps: PartyTieOutLine[];
  /** Every total agrees. A line that names nobody may leave gaps that cancel out: it is owed, but unclaimed. */
  tied: boolean;
}

/**
 * The subledger against its control accounts on `asOf`, party by party and currency by currency.
 *
 * In the documents' own currency, so it says the same before the close revalues the balances and
 * after: comparing in the books' currency would show the unrealised difference as a gap every month.
 *
 * `documentsSql` is the subledger's own: `date`, `party_id`, `amount` as owed and `currency_code`, with
 * `$1` for the organisation.
 */
export async function partyTieOut(
  manager: EntityManager,
  organizationId: string,
  party: LedgerParty,
  documentsSql: string,
  asOf: string,
): Promise<PartyTieOut> {
  const { table, name } = SUBLEDGERS[party];
  const rows = await manager.query<Array<{ party_id: string | null; party_name: string | null; currency_code: string; subledger: string; ledger: string }>>(
    `SELECT b.party_id, p."${name}" AS party_name, b.currency_code, SUM(b.subledger) AS subledger, SUM(b.ledger) AS ledger
       FROM (SELECT party_id, upper(currency_code) AS currency_code, amount AS subledger, 0 AS ledger FROM (${documentsSql}) d WHERE date <= $2
             UNION ALL
             SELECT party_id, currency_code, amount, 0 FROM (${partyEntriesSql(party)}) i WHERE date <= $2
             UNION ALL
             SELECT party_id, currency_code, 0, amount FROM (${partyLinesSql(party)}) l WHERE date <= $2) b
       LEFT JOIN "${table}" p ON p."id" = b.party_id
      GROUP BY b.party_id, p."${name}", b.currency_code`,
    [organizationId, asOf],
  );
  const totals = new Map<string, { subledger: number; ledger: number }>();
  const gaps: PartyTieOutLine[] = [];
  for (const row of rows) {
    const [subledger, ledger] = [toCents(Number(row.subledger)), toCents(Number(row.ledger))];
    const total = totals.get(row.currency_code) ?? { subledger: 0, ledger: 0 };
    totals.set(row.currency_code, { subledger: total.subledger + subledger, ledger: total.ledger + ledger });
    if (subledger !== ledger) {
      gaps.push({ partyId: row.party_id, partyName: row.party_name, currencyCode: row.currency_code, ...money(subledger, ledger) });
    }
  }
  return {
    asOf,
    totals: [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currencyCode, sums]) => ({ currencyCode, ...money(sums.subledger, sums.ledger) })),
    gaps: gaps.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference)),
    tied: [...totals.values()].every((sums) => sums.subledger === sums.ledger),
  };
}

function money(subledgerCents: number, ledgerCents: number) {
  return { subledger: fromCents(subledgerCents), ledger: fromCents(ledgerCents), difference: fromCents(subledgerCents - ledgerCents) };
}
