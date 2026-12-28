import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { ActivityAction, ActivityEntity, OverviewActivity } from '@virtex/shared/types';
import { ACTIVITY_ACTIONS, ACTIVITY_ENTITIES } from '@virtex/shared/types';
import { hasPermission } from '@virtex/shared/util-auth';

import { PERMISSIONS, type Permission } from '../shared/permissions';
import type { Viewer } from '../shared/viewer';

interface ActivitySource {
  /** What it takes to read this document in its own list. */
  readonly permission: Permission;
  /** Where the audited payload keeps what names the document and what it is worth. */
  readonly reference: readonly string[];
  readonly counterparty?: readonly string[];
  readonly amount?: readonly string[];
  /**
   * Who the document is with, when the payload holds only their id. The table and the column that
   * names them are written here and never come from the request.
   */
  readonly party?: { readonly key: string; readonly table: 'customers' | 'suppliers'; readonly name: string };
  /** Issued from a branch: somebody limited to some branches sees only theirs, as in its list. */
  readonly byBranch?: true;
}

const CUSTOMER = { key: 'customerId', table: 'customers', name: '"companyName"' } as const;
const SUPPLIER = { key: 'vendorId', table: 'suppliers', name: '"name"' } as const;

/**
 * Which documents are told, and who may be told about them.
 *
 * Only business documents. Provisioning writes far more audit rows than anything a person does — a
 * new tenant alone produces a hundred `accounting_periods` and fifty `document_sequences` — and a
 * feed led by those says nothing about the business. The list itself is the shared
 * `ACTIVITY_ENTITIES`, so an entity added here without its sentence in the client does not compile.
 */
const SOURCES: Record<ActivityEntity, ActivitySource> = {
  invoices: {
    permission: PERMISSIONS.INVOICES_VIEW,
    reference: ['invoiceNumber', 'fiscalNumber'],
    counterparty: ['customerName'],
    amount: ['total'],
    party: CUSTOMER,
    byBranch: true,
  },
  // The permission of its own list: quotes are read with `invoices:view`, not with the CRM's.
  quotes: {
    permission: PERMISSIONS.INVOICES_VIEW,
    reference: ['quoteNumber'],
    amount: ['total'],
    party: CUSTOMER,
    byBranch: true,
  },
  customer_payments: {
    permission: PERMISSIONS.ACCOUNTS_RECEIVABLE_VIEW,
    reference: ['receiptNumber'],
    amount: ['totalAmount'],
    party: CUSTOMER,
    byBranch: true,
  },
  vendor_bills: {
    permission: PERMISSIONS.ACCOUNTS_PAYABLE_VIEW,
    reference: ['supplierFiscalNumber', 'supplierInvoiceNumber'],
    amount: ['total'],
    party: SUPPLIER,
    byBranch: true,
  },
  // The payment as the document it is, not one row per bill it settled (`vendor_payment`).
  payment_batches: {
    permission: PERMISSIONS.ACCOUNTS_PAYABLE_VIEW,
    reference: ['number'],
    byBranch: true,
  },
  journal_entries: {
    permission: PERMISSIONS.JOURNAL_ENTRIES_VIEW,
    reference: ['entryNumber'],
    counterparty: ['description'],
  },
  customers: { permission: PERMISSIONS.CUSTOMERS_VIEW, reference: ['companyName'] },
  suppliers: { permission: PERMISSIONS.SUPPLIERS_VIEW, reference: ['name'] },
  products: { permission: PERMISSIONS.PRODUCTS_VIEW, reference: ['name', 'sku'] },
  workflow_definitions: { permission: PERMISSIONS.WORKFLOW_VIEW, reference: ['name', 'key'] },
};

/** How many audit rows are read per line shown: issuing one invoice writes several. */
const ROWS_PER_LINE = 6;

/** What a creation and the updates it brings about take, with room for a slow one. */
const ONE_ACT_MS = 60_000;

interface AuditRow {
  id: string;
  entity: ActivityEntity;
  entity_id: string;
  action: ActivityAction;
  payload: Record<string, unknown> | null;
  actor: string | null;
  at: Date;
}

/**
 * What has happened in the company lately, from the audit trail.
 *
 * ## What this replaces
 *
 * The page had no server behind it at all: its client service carried six invented invoices and
 * payments. A new tenant who had issued nothing saw a month of trading that never happened. Data a
 * person cannot tell from real data is worse than an empty state: it teaches them not to trust the
 * screen. Everything here is a row of the trail.
 */
@Injectable()
export class RecentActivityService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * The latest changes this person may read, one line per document.
   *
   * The permission filter is per document type, not per page: a salesperson who may read invoices
   * but not the ledger sees the invoices and not the entries they posted. Showing the row and
   * hiding the amount would still disclose that the document exists, which for a payroll journal
   * is most of the secret.
   */
  async list(viewer: Viewer, limit = 10): Promise<OverviewActivity[]> {
    // Through the shared matcher, not `includes`: a role granted `invoices:*` — or the wildcard an
    // administrator carries — satisfies `invoices:view`, and a plain membership test silently
    // showed an administrator an empty page.
    const allowed = ACTIVITY_ENTITIES.filter((entity) => hasPermission([...viewer.permissions], [SOURCES[entity].permission]));
    if (allowed.length === 0) return [];

    const rows = oneLinePerDocument(await this.read(viewer, allowed, limit * ROWS_PER_LINE)).slice(0, limit);
    const names = await this.partyNames(viewer.organizationId, rows);

    return rows.map((row) => {
      const source = SOURCES[row.entity];
      const payload = row.payload ?? {};
      const partyId = source.party && payload[source.party.key];
      return {
        id: row.id,
        entity: row.entity,
        entityId: row.entity_id,
        action: row.action,
        reference: text(payload, source.reference),
        counterparty: text(payload, source.counterparty) ?? (typeof partyId === 'string' ? names.get(partyId) ?? null : null),
        amount: amount(payload, source.amount),
        currencyCode: text(payload, ['currencyCode']),
        actorName: row.actor?.trim() || null,
        timestamp: row.at.toISOString(),
      };
    });
  }

  private read(viewer: Viewer, entities: readonly ActivityEntity[], take: number): Promise<AuditRow[]> {
    // The trail does not carry the branch, so a limited person's rows are checked against the
    // document they are about. The id is text in the trail and is compared as a uuid, so the
    // document's primary key is used.
    const visible = viewer.branches
      ? entities.map((entity) =>
          SOURCES[entity].byBranch
            ? `(log."entity" = '${entity}' AND EXISTS (
                 SELECT 1 FROM "${entity}" document
                  WHERE document."organization_id" = $1
                    AND document."id" = CASE WHEN log."entity_id" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN log."entity_id"::uuid END
                    AND document."branch_id" = ANY($5::uuid[])))`
            : `log."entity" = '${entity}'`,
        )
      : ['$5::uuid[] IS NULL'];

    return this.dataSource.query(
      `SELECT log."id", log."entity", log."entity_id", log."actionType" AS action, log."new_value" AS payload,
              log."created_at" AS at, concat_ws(' ', actor."firstName", actor."lastName") AS actor
         FROM "audit_logs" log
         LEFT JOIN "users" actor ON actor."id" = log."user_id"
        WHERE log."organization_id" = $1
          AND log."entity" = ANY($2::text[])
          AND log."actionType"::text = ANY($3::text[])
          AND (${visible.join(' OR ')})
        ORDER BY log."created_at" DESC, log."id"
        LIMIT $4`,
      [viewer.organizationId, entities, ACTIVITY_ACTIONS, take, viewer.branches],
    );
  }

  /** The names behind the ids, one query per table rather than one per row. */
  private async partyNames(organizationId: string, rows: readonly AuditRow[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const party of [CUSTOMER, SUPPLIER]) {
      const ids = new Set<string>();
      for (const row of rows) {
        const source = SOURCES[row.entity];
        const id = row.payload?.[party.key];
        if (source.party === party && typeof id === 'string' && !text(row.payload ?? {}, source.counterparty)) ids.add(id);
      }
      if (!ids.size) continue;
      const found: { id: string; name: string }[] = await this.dataSource.query(
        `SELECT "id", ${party.name} AS name FROM "${party.table}" WHERE "organization_id" = $1 AND "id"::text = ANY($2::text[])`,
        [organizationId, [...ids]],
      );
      for (const { id, name } of found) names.set(id, name);
    }
    return names;
  }
}

/**
 * The latest state of each document, told as what the person did to it.
 *
 * Issuing an invoice writes its creation and several updates in one second, and the feed was ten
 * lines about the same invoice. The newest row stands for the document, and creating it is what
 * happened when its creation is part of the same act. One from days ago is not: a sale moved the
 * stock of a product and the feed said it had been added to the catalogue a second before.
 */
function oneLinePerDocument(rows: readonly AuditRow[]): AuditRow[] {
  const lines = new Map<string, AuditRow>();
  for (const row of rows) {
    const key = `${row.entity}:${row.entity_id}`;
    const latest = lines.get(key);
    if (!latest) lines.set(key, { ...row });
    else if (row.action === 'CREATE' && latest.action === 'UPDATE' && latest.at.getTime() - row.at.getTime() <= ONE_ACT_MS) latest.action = 'CREATE';
  }
  return [...lines.values()];
}

function text(payload: Record<string, unknown>, keys: readonly string[] = []): string | null {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

function amount(payload: Record<string, unknown>, keys: readonly string[] = []): number | null {
  for (const key of keys) {
    const value = payload[key];
    const parsed = typeof value === 'string' ? Number(value) : value;
    if (typeof parsed === 'number' && Number.isFinite(parsed)) return parsed;
  }
  return null;
}
