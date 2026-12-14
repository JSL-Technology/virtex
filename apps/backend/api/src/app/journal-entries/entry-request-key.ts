import { createHash } from 'crypto';

/** `journal_entries.idempotency_key` is varchar(200); the prefix and a long key must fit in it. */
const COLUMN_LENGTH = 200;

/**
 * The key a manual entry posted over HTTP carries: the request's `Idempotency-Key`, in a namespace
 * of its own (`http:`), so it can never meet a key the product writes for itself (`invoice:…`,
 * `payroll:…`, `bank-rule:…`). A key too long for the column is carried as its SHA-256.
 *
 * With it the route is resumable (P-01, extended to journal entries): a retry after a crash between
 * the commit and the record of completion finds the entry already posted under the same key and
 * answers with it, instead of being refused as «in progress» for good.
 */
export function entryKeyOfRequest(header: string | null | undefined): string | undefined {
  const key = header?.trim();
  if (!key) return undefined;
  const namespaced = `http:${key}`;
  return namespaced.length <= COLUMN_LENGTH ? namespaced : `http:sha256:${createHash('sha256').update(key).digest('hex')}`;
}
