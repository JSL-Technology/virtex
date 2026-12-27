import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { UpcomingEvent, UpcomingKind } from '@virtex/shared/types';
import { UPCOMING_KINDS } from '@virtex/shared/types';
import { hasPermission } from '@virtex/shared/util-auth';

import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { periodCloseDueSql } from '../shared/database/period-close-due';
import type { Viewer } from '../shared/viewer';
import { PERMISSIONS, type Permission } from '../shared/permissions';
import { OwedRegistry } from '../contracts/owed/owed.contract';
import { addDaysIso } from '../common/dates';

/**
 * Where each kind of due date is read, and what it takes to be told about it.
 *
 * The same permission as the list the document lives in: «this invoice falls due» is the invoice's
 * own date, and gating it more tightly would hide from a salesperson what they can already read a
 * click away. `$1` is the company, `$2` today, `$3` the horizon, `$4` the branches (null: all),
 * `$5` how many.
 */
const SOURCES: Record<UpcomingKind, { permission: Permission; sql: (owed: OwedRegistry) => string }> = {
  RECEIVABLE_DUE: {
    permission: PERMISSIONS.INVOICES_VIEW,
    sql: ({ receivables }) => `SELECT i."id", to_char(i."dueDate", 'YYYY-MM-DD') AS date, i."invoiceNumber" AS reference,
                 i."customerName" AS counterparty, i."balance" AS amount, i."currency_code" AS currency
            FROM "invoices" i
           WHERE i."organization_id" = $1 AND ${receivables.owed('i')}
             AND i."dueDate" BETWEEN $2::date AND $3::date
             AND ($4::uuid[] IS NULL OR i."branch_id" = ANY($4::uuid[]))
           ORDER BY i."dueDate", i."id" LIMIT $5`,
  },
  PAYABLE_DUE: {
    permission: PERMISSIONS.ACCOUNTS_PAYABLE_VIEW,
    sql: ({ payables }) => `SELECT b."id", to_char(b."dueDate", 'YYYY-MM-DD') AS date,
                 COALESCE(NULLIF(b."supplier_fiscal_number", ''), b."supplier_invoice_number") AS reference,
                 s."name" AS counterparty, b."balance" AS amount, b."currency_code" AS currency
            FROM "vendor_bills" b
            LEFT JOIN "suppliers" s ON s."id" = b."vendor_id"
           WHERE b."organization_id" = $1 AND ${payables.owed('b')}
             AND b."dueDate" BETWEEN $2::date AND $3::date
             AND ($4::uuid[] IS NULL OR b."branch_id" = ANY($4::uuid[]))
           ORDER BY b."dueDate", b."id" LIMIT $5`,
  },
  PERIOD_CLOSE: {
    permission: PERMISSIONS.ACCOUNTING_VIEW,
    // The books are the company's, not a branch's: `$4` is named only so it has a type.
    sql: () => `SELECT p."id", to_char(p."end_date", 'YYYY-MM-DD') AS date, p."name" AS reference,
                 NULL AS counterparty, NULL AS amount, NULL AS currency
            FROM "accounting_periods" p
           WHERE p."organization_id" = $1 AND p."status" = 'OPEN'
             AND p."end_date" BETWEEN $2::date AND $3::date
             AND ($4::uuid[] IS NULL OR true)
             AND ${periodCloseDueSql('p', '$1')}
           ORDER BY p."end_date", p."id" LIMIT $5`,
  },
};

interface DueRow {
  id: string;
  date: string;
  reference: string | null;
  counterparty: string | null;
  amount: string | null;
  currency: string | null;
}

/**
 * What falls due next, from the documents themselves.
 *
 * Only what is still to come. What is already late is pending work and belongs to the module
 * inbox, which counts it with its branch and its permission; the same overdue invoice used to be
 * on the home page twice.
 *
 * No fiscal calendar: filing dates are law, they differ per market and per taxpayer regime, and a
 * deadline this product invented would be worse than one it omits.
 */
@Injectable()
export class UpcomingEventsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly owed: OwedRegistry,
  ) {}

  async list(viewer: Viewer, days = 30, limit = 10): Promise<UpcomingEvent[]> {
    const kinds = UPCOMING_KINDS.filter((kind) => hasPermission([...viewer.permissions], [SOURCES[kind].permission]));
    if (kinds.length === 0) return [];

    // The company's day, not the server's: from eight in the evening in Santo Domingo, an invoice
    // due today was already tomorrow's.
    const today = await organizationToday(this.dataSource.manager, viewer.organizationId);
    const horizon = addDaysIso(today, days);

    const found = await Promise.all(
      kinds.map(async (kind) => {
        const rows: DueRow[] = await this.dataSource.query(SOURCES[kind].sql(this.owed), [viewer.organizationId, today, horizon, viewer.branches, limit]);
        return rows.map((row) => ({
          id: `${kind}:${row.id}`,
          kind,
          documentId: row.id,
          date: row.date,
          reference: row.reference,
          counterparty: row.counterparty,
          amount: row.amount === null ? null : Number(row.amount),
          currencyCode: row.currency,
        }));
      }),
    );
    return found
      .flat()
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, limit);
  }
}
