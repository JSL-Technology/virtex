/**
 * The books of a company as they were before entries said where they came from, for `upgrade-path.ts`.
 *
 * One entry of each kind the backfill treats differently: a document that names its entries, one
 * whose document is only in its key, a reversal, an entry a person wrote and one submitted for
 * approval, an opening, a year-end transfer, a payment to one supplier and one to several.
 */
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';

const id = (n: number): string => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, '0')}`;

const LEDGER = id(1);
const JOURNAL = id(2);
const CASH = id(10);
const RECEIVABLE = id(11);
const PAYABLE = id(12);
const REVENUE = id(13);
const EXPENSE = id(14);
const RETAINED = id(15);
const CUSTOMER = id(20);
const SUPPLIER = id(21);
const OTHER_SUPPLIER = id(22);
const BANK = id(23);
const INVOICE = id(30);
const PAYMENT = id(31);
const BILLS = [id(32), id(33), id(34)] as const;
const BATCH_OF_ONE = id(35);
const BATCH_OF_SEVERAL = id(36);
const YEAR = id(40);
const PERIOD = id(41);
const RECURRING = id(42);
const WRITER = id(50);
const POSTER = id(51);
const POLICY = id(52);
const OPENING_KEY = 'opening-balances:upgrade-probe';

interface Entry {
  id: string;
  /** What it must be called afterwards; `null` when nothing says. */
  source: `${string}:${string}` | null;
  /** Who must be its author afterwards. */
  author: string | null;
  reason?: string;
  key?: string;
  type?: 'CLOSING_ENTRY' | 'OPENING_BALANCE' | 'SYSTEM_GENERATED';
  /** Its type afterwards, when it is not the one it had. */
  becomes?: 'CLOSING_ENTRY';
  reverses?: string;
  postedBy?: string;
  /** Account, amount (debit positive) and, afterwards, whose line it is. */
  lines: ReadonlyArray<readonly [account: string, amount: number, party?: string]>;
}

const sale = [[RECEIVABLE, 118, CUSTOMER], [REVENUE, -100], [REVENUE, -18]] as const;
const undone = [[RECEIVABLE, -118, CUSTOMER], [REVENUE, 100], [REVENUE, 18]] as const;

/** `uuidOf` of `opening-balances-data-transfer.provider.ts`: the import derives the document's id from its content. */
function uuidOf(text: string): string {
  const hex = createHash('sha256').update(text).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const ENTRIES: readonly Entry[] = [
  { id: id(100), reason: 'invoice', source: `SALES_INVOICE:${INVOICE}`, author: null, lines: sale },
  { id: id(101), reason: 'invoice-cancellation', reverses: id(100), source: `SALES_INVOICE:${INVOICE}`, author: null, lines: undone },
  { id: id(102), reason: 'customer-payment', source: `CUSTOMER_PAYMENT:${PAYMENT}`, author: null, lines: [[CASH, 118], [RECEIVABLE, -118, CUSTOMER]] },
  { id: id(103), reason: 'vendor-bill', source: `VENDOR_BILL:${BILLS[0]}`, author: null, lines: [[EXPENSE, 50], [PAYABLE, -50, SUPPLIER]] },
  { id: id(104), reason: 'vendor-payment', source: `VENDOR_PAYMENT:${BATCH_OF_ONE}`, author: null, lines: [[PAYABLE, 50, SUPPLIER], [CASH, -50]] },
  // One line for two suppliers: nobody can say whose it is, so nobody is written down.
  { id: id(105), reason: 'vendor-payment', source: `VENDOR_PAYMENT:${BATCH_OF_SEVERAL}`, author: null, lines: [[PAYABLE, 70], [CASH, -70]] },
  { id: id(106), reason: 'recurring-entry', key: `recurring:${RECURRING}:2025-03-01`, source: `RECURRING_ENTRY:${RECURRING}`, author: null, lines: [[EXPENSE, 10], [CASH, -10]] },
  { id: id(107), reason: 'opening-balances-import', key: OPENING_KEY, type: 'OPENING_BALANCE', source: `OPENING_BALANCES:${uuidOf(OPENING_KEY)}`, author: null, lines: [[CASH, 500], [RETAINED, -500]] },
  { id: id(108), reason: 'result-transfer', type: 'CLOSING_ENTRY', source: `FISCAL_YEAR:${YEAR}`, author: null, lines: [[RETAINED, 60], [EXPENSE, -60]] },
  // The year reopened, by a release that neither said which process wrote it nor knew it for a closing entry.
  { id: id(113), reverses: id(108), type: 'SYSTEM_GENERATED', becomes: 'CLOSING_ENTRY', postedBy: POSTER, source: `FISCAL_YEAR:${YEAR}`, author: POSTER, lines: [[RETAINED, -60], [EXPENSE, 60]] },
  // Typed as a closing entry through the API. Wrong, and for the accountant to correct: nothing here touches it.
  { id: id(114), type: 'CLOSING_ENTRY', postedBy: POSTER, source: null, author: POSTER, lines: [[EXPENSE, 30], [CASH, -30]] },
  // Its document is gone, or never named it. Blank, not guessed.
  { id: id(109), reason: 'invoice', source: null, author: null, lines: [[RECEIVABLE, 1], [REVENUE, -1]] },
  { id: id(110), postedBy: POSTER, source: null, author: POSTER, lines: [[EXPENSE, 20], [CASH, -20]] },
  { id: id(111), postedBy: POSTER, reverses: id(110), source: `JOURNAL_ENTRY:${id(110)}`, author: POSTER, lines: [[EXPENSE, -20], [CASH, 20]] },
  { id: id(112), postedBy: POSTER, source: null, author: WRITER, lines: [[EXPENSE, 9_000], [CASH, -9_000]] },
];

const ACCOUNTS = [
  [CASH, '1101', 'ASSET', 'CURRENT_ASSET', 'DEBIT', 'CASH'],
  // Found by the settings and not by a role, as a chart from before the roles is.
  [RECEIVABLE, '1201', 'ASSET', 'CURRENT_ASSET', 'DEBIT', null],
  [PAYABLE, '2101', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT', 'ACCOUNTS_PAYABLE'],
  [REVENUE, '4101', 'REVENUE', 'OPERATING_REVENUE', 'CREDIT', null],
  [EXPENSE, '5101', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT', null],
  [RETAINED, '3201', 'EQUITY', 'RETAINED_EARNINGS', 'CREDIT', null],
] as const;

/** Everything in one transaction, as a posting is: the checks that it balances run at its commit. */
export function insertBooks(ds: DataSource, org: string): Promise<void> {
  return ds.transaction(async (q) => {
    const insert = (table: string, row: Record<string, unknown>) => insertRow(q, table, row);
    await insert('ledgers', { id: LEDGER, organization_id: org, name: 'upgrade-probe', currency: 'DOP', is_default: true });
    await insert('journals', { id: JOURNAL, organization_id: org, code: 'UP', name: 'upgrade-probe', type: 'GENERAL' });
    for (const [accountId, code, type, category, nature, role] of ACCOUNTS) {
      await insert('accounts', { id: accountId, organization_id: org, code: `UP-${code}`, name: { es: code }, type, category, nature, system_role: role, version: 1 });
    }
    await q.query(
      `INSERT INTO "organization_settings" ("organization_id", "base_currency", "default_accounts_receivable_id") VALUES ($1, 'DOP', $2)
       ON CONFLICT ("organization_id") DO UPDATE SET "default_accounts_receivable_id" = EXCLUDED."default_accounts_receivable_id"`,
      [org, RECEIVABLE],
    );
    await insert('customers', { id: CUSTOMER, organization_id: org });
    for (const supplier of [SUPPLIER, OTHER_SUPPLIER]) await insert('suppliers', { id: supplier, organization_id: org, name: supplier });
    await insert('bank_accounts', { id: BANK, organization_id: org, name: 'upgrade-probe', currency_code: 'DOP', gl_account_id: CASH });
    await insert('fiscal_years', { id: YEAR, organization_id: org, start_date: '2025-01-01', end_date: '2025-12-31' });
    await insert('accounting_periods', { id: PERIOD, organization_id: org, name: '2025-03', start_date: '2025-03-01', end_date: '2025-03-31' });

    for (const entry of ENTRIES) {
      await insert('journal_entries', {
        id: entry.id,
        organization_id: org,
        ledger_id: LEDGER,
        journal_id: JOURNAL,
        date: '2025-03-10',
        description: 'upgrade-probe',
        status: 'Draft',
        entryType: entry.type ?? 'MANUAL',
        system_reason: entry.reason ?? null,
        idempotency_key: entry.key ?? null,
        reverses_entry_id: entry.reverses ?? null,
        posted_by_user_id: entry.postedBy ?? null,
      });
      for (const [account, amount] of entry.lines) {
        const sides = { debit: Math.max(amount, 0), credit: Math.max(-amount, 0) };
        const line = await insert('journal_entry_lines', { journal_entry_id: entry.id, account_id: account, ...sides });
        await insert('journal_entry_line_valuations', { journal_entry_line_id: line, ledger_id: LEDGER, ...sides });
      }
      await q.query(`UPDATE "journal_entries" SET "status" = 'Posted', "entry_number" = $2, "posted_at" = now() WHERE "id" = $1`, [
        entry.id,
        `UP-${entry.id.slice(-3)}`,
      ]);
    }

    await q.query(`UPDATE "fiscal_years" SET "closing_journal_entry_id" = $2 WHERE "id" = $1`, [YEAR, id(108)]);
    const amounts = { subtotal: 100, tax: 18, total: 118, currency_code: 'DOP', total_in_base_currency: 118, version: 1 };
    await insert('invoices', { id: INVOICE, organization_id: org, invoiceNumber: 'UP-1', customerName: 'upgrade-probe', customer_id: CUSTOMER, issueDate: '2025-03-10', dueDate: '2025-04-10', ...amounts, journal_entry_id: id(100), cancellation_journal_entry_id: id(101) });
    await insert('customer_payments', { id: PAYMENT, organization_id: org, customer_id: CUSTOMER, payment_date: '2025-03-10', bank_account_id: BANK, total_amount: 118, currency_code: 'DOP', journal_entry_id: id(102) });
    for (const [bill, supplier, entry] of [[BILLS[0], SUPPLIER, id(103)], [BILLS[1], SUPPLIER, null], [BILLS[2], OTHER_SUPPLIER, null]] as const) {
      await insert('vendor_bills', { id: bill, organization_id: org, vendor_id: supplier, date: '2025-03-10', dueDate: '2025-04-10', total: 50, currency_code: 'DOP', total_in_base_currency: 50, version: 1, journal_entry_id: entry });
    }
    for (const [batch, entry, bills] of [[BATCH_OF_ONE, id(104), [BILLS[0]]], [BATCH_OF_SEVERAL, id(105), [BILLS[1], BILLS[2]]]] as const) {
      await insert('payment_batches', { id: batch, organization_id: org, payment_date: '2025-03-10', bank_account_id: BANK, number: `UP-${batch.slice(-2)}`, journal_entry_id: entry });
      for (const bill of bills) await insert('vendor_payment', { vendor_bill_id: bill, date: '2025-03-10', amount: 50, payment_batch_id: batch });
    }
    await insert('approval_policies', { id: POLICY, organization_id: org, name: 'upgrade-probe', documentType: 'JOURNAL_ENTRY' });
    await insert('approval_requests', { organization_id: org, documentId: id(112), documentType: 'JOURNAL_ENTRY', status: 'APPROVED', currentStep: 1, policyId: POLICY, requested_by_user_id: WRITER });
  });
}

async function insertRow(q: EntityManager, table: string, row: Record<string, unknown>): Promise<string> {
  const names = Object.keys(row);
  const [inserted] = await q.query(
    `INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    names.map((name) => row[name]),
  );
  return inserted.id;
}

/** Every entry says what it must, nothing that was posted changed, and nothing was guessed. */
export async function verifyBooks(ds: DataSource, org: string): Promise<string[]> {
  const rows: Array<{ id: string; source: string | null; author: string | null; type: string; lines: string }> = await ds.query(
    `SELECT e."id", e."source_type" || ':' || e."source_id" AS source, e."created_by_user_id" AS author, e."entryType" AS type,
            (SELECT string_agg(concat_ws(' ', l."account_id", (l."debit" - l."credit")::float, l."customer_id", l."supplier_id"), ', ' ORDER BY l."line_number")
               FROM "journal_entry_lines" l WHERE l."journal_entry_id" = e."id") AS lines
       FROM "journal_entries" e WHERE e."organization_id" = $1 AND e."description" = 'upgrade-probe'`,
    [org],
  );
  const found = new Map(rows.map((row) => [row.id, row]));
  return ENTRIES.flatMap((entry) => {
    const row = found.get(entry.id);
    const expected = {
      source: entry.source,
      author: entry.author,
      type: entry.becomes ?? entry.type ?? 'MANUAL',
      lines: entry.lines.map(([account, amount, party]) => [account, amount, party].filter((part) => part !== undefined).join(' ')).join(', '),
    };
    return (['source', 'author', 'type', 'lines'] as const)
      .filter((field) => row?.[field] !== expected[field])
      .map((field) => `asiento ${entry.id.slice(-3)} (${entry.reason ?? 'de una persona'}): ${field} es «${row?.[field]}» y debía ser «${expected[field]}»`);
  });
}
