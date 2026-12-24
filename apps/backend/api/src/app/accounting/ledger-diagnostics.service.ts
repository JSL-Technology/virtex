import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { LEDGER_STATUSES_SQL } from '../contracts/accounting/ledger-statuses.contract';
import { ACCRUAL_REVERSAL_FAILED, dueAccruals } from '../journal-entries/auto-reversal.service';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';

/** What one kind of finding shows on the screen; the count is of all of them. */
const SHOWN = 100;

export type LedgerFindingKind =
  /** An accrual whose reversal date has passed and that is still standing. */
  | 'ACCRUAL_NOT_REVERSED'
  /** An entry of a special type no process wrote: a report that leaves the type out leaves it out. */
  | 'ENTRY_MISTYPED'
  /** A closed year whose result was not transferred whole, or was transferred twice. */
  | 'YEAR_RESULT_NOT_CLEARED'
  /** Lines on receivables or payables that name nobody. */
  | 'CONTROL_LINES_WITHOUT_PARTY';

export interface LedgerFinding {
  /** The entry, the fiscal year or the account it is about. */
  subject: { type: 'JOURNAL_ENTRY' | 'FISCAL_YEAR' | 'ACCOUNT'; id: string; label: string };
  date: string | null;
  amount: number | null;
  /** How many lines it sums, where it is a sum. */
  count: number | null;
  /** Why it is still so, when something was tried and refused. */
  reason: { messageKey: string; params: Record<string, unknown> } | null;
}

export interface LedgerDiagnostics {
  asOf: string;
  currencyCode: string;
  findings: Array<{ kind: LedgerFindingKind; count: number; items: LedgerFinding[] }>;
}

interface Row {
  id: string;
  label: string | null;
  date: string | null;
  amount: string | null;
  lines: number | null;
  reason: LedgerFinding['reason'];
  total: number;
}

/**
 * What is wrong in the books that no operation will refuse, because it is already there.
 *
 * The rules of the ledger keep a new entry from doing it (C-01, C-08, C-34, C-42), and a migration
 * does not rewrite what was posted: the accountant does, by reversing and posting again. This lists
 * what there is to correct, with where to correct it. It reads and changes nothing.
 */
@Injectable()
export class LedgerDiagnosticsService {
  constructor(private readonly dataSource: DataSource) {}

  /** `asOf` limits it to what is dated by then: what the close of a period asks. Today otherwise. */
  async run(organizationId: string, asOf?: string): Promise<LedgerDiagnostics> {
    const date = asOf ?? (await organizationToday(this.dataSource.manager, organizationId));
    const [settings] = await this.dataSource.query(`SELECT "base_currency" AS currency FROM "organization_settings" WHERE "organization_id" = $1`, [organizationId]);
    const findings: LedgerDiagnostics['findings'] = [];
    const add = (kind: LedgerFindingKind, type: LedgerFinding['subject']['type'], rows: Row[]) => {
      if (rows.length === 0) return;
      findings.push({
        kind,
        count: rows[0].total,
        items: rows.map((row) => ({
          subject: { type, id: row.id, label: row.label ?? row.id },
          date: row.date,
          amount: row.amount === null ? null : Number(row.amount),
          count: row.lines,
          reason: row.reason,
        })),
      });
    };
    add('YEAR_RESULT_NOT_CLEARED', 'FISCAL_YEAR', await this.yearsNotCleared(organizationId, date));
    add('ENTRY_MISTYPED', 'JOURNAL_ENTRY', await this.mistypedEntries(organizationId, date));
    add('ACCRUAL_NOT_REVERSED', 'JOURNAL_ENTRY', await this.accrualsNotReversed(organizationId, date));
    add('CONTROL_LINES_WITHOUT_PARTY', 'ACCOUNT', await this.linesWithoutParty(organizationId, date));
    return { asOf: date, currencyCode: settings?.currency ?? '', findings };
  }

  private async accrualsNotReversed(organizationId: string, asOf: string): Promise<Row[]> {
    const due = await dueAccruals(this.dataSource, organizationId, asOf);
    if (due.length === 0) return [];
    return this.dataSource.query(
      `SELECT e."id", e."entry_number" AS label, to_char(e."date", 'YYYY-MM-DD') AS date, NULL AS lines, $4::int AS total,
              (SELECT SUM(l."debit") FROM "journal_entry_lines" l WHERE l."journal_entry_id" = e."id") AS amount,
              (SELECT a."new_value"->'reason' FROM "audit_logs" a
                WHERE a."organization_id" = $1 AND a."entity" = 'journal_entries' AND a."entity_id" = e."id"::text AND a."new_value"->>'event' = $3
                ORDER BY a."created_at" DESC LIMIT 1) AS reason
         FROM "journal_entries" e WHERE e."organization_id" = $1 AND e."id" = ANY($2::uuid[]) ORDER BY e."date", e."entry_number"`,
      [organizationId, due.slice(0, SHOWN).map((accrual) => accrual.id), ACCRUAL_REVERSAL_FAILED, due.length],
    );
  }

  private mistypedEntries(organizationId: string, asOf: string): Promise<Row[]> {
    return this.dataSource.query(
      `SELECT e."id", e."entry_number" AS label, to_char(e."date", 'YYYY-MM-DD') AS date, NULL AS lines, NULL AS reason,
              (SELECT SUM(l."debit") FROM "journal_entry_lines" l WHERE l."journal_entry_id" = e."id") AS amount,
              (count(*) OVER ())::int AS total
         FROM "journal_entries" e
        WHERE e."organization_id" = $1 AND e."date" <= $2 AND e."status" = 'Posted' AND NOT e."is_reversed"
          AND e."entryType" <> 'MANUAL' AND e."system_reason" IS NULL AND e."source_type" IS NULL AND e."reverses_entry_id" IS NULL
        ORDER BY e."date", e."entry_number" LIMIT ${SHOWN}`,
      [organizationId, asOf],
    );
  }

  /** After the transfer, the year's income and expense accounts add up to nothing. */
  private yearsNotCleared(organizationId: string, asOf: string): Promise<Row[]> {
    return this.dataSource.query(
      `SELECT r.*, (count(*) OVER ())::int AS total FROM (
         SELECT y."id", to_char(y."start_date", 'YYYY-MM-DD') || ' – ' || to_char(y."end_date", 'YYYY-MM-DD') AS label,
                to_char(y."end_date", 'YYYY-MM-DD') AS date, NULL AS lines, NULL AS reason,
                (SELECT SUM(l."credit" - l."debit")
                   FROM "journal_entries" e
                   JOIN "ledgers" g ON g."id" = e."ledger_id" AND g."is_default"
                   JOIN "journal_entry_lines" l ON l."journal_entry_id" = e."id"
                   JOIN "accounts" a ON a."id" = l."account_id" AND a."type" IN ('REVENUE', 'EXPENSE')
                  WHERE e."organization_id" = y."organization_id" AND e."date" BETWEEN y."start_date" AND y."end_date"
                    AND e."status" IN ${LEDGER_STATUSES_SQL}) AS amount
           FROM "fiscal_years" y WHERE y."organization_id" = $1 AND y."status" = 'CLOSED' AND y."start_date" <= $2) r
        WHERE r.amount <> 0 ORDER BY r.date LIMIT ${SHOWN}`,
      [organizationId, asOf],
    );
  }

  private linesWithoutParty(organizationId: string, asOf: string): Promise<Row[]> {
    return this.dataSource.query(
      `SELECT a."id", a."code" AS label, to_char(MAX(e."date"), 'YYYY-MM-DD') AS date, count(*)::int AS lines, NULL AS reason,
              SUM(l."debit" - l."credit") AS amount, (count(*) OVER ())::int AS total
         FROM "journal_entries" e
         JOIN "journal_entry_lines" l ON l."journal_entry_id" = e."id"
         JOIN "accounts" a ON a."id" = l."account_id"
         JOIN "organization_settings" s ON s."organization_id" = e."organization_id"
        WHERE e."organization_id" = $1 AND e."date" <= $2 AND e."status" IN ${LEDGER_STATUSES_SQL}
          AND l."customer_id" IS NULL AND l."supplier_id" IS NULL
          AND (a."system_role" IN ('ACCOUNTS_RECEIVABLE', 'CUSTOMER_ADVANCES', 'ACCOUNTS_PAYABLE')
               OR a."id" IN (s."default_accounts_receivable_id", s."default_customer_advances_account_id", s."default_accounts_payable_id"))
        GROUP BY a."id", a."code"
       HAVING SUM(l."debit" - l."credit") <> 0
        ORDER BY a."code" LIMIT ${SHOWN}`,
      [organizationId, asOf],
    );
  }
}
