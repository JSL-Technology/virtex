import { documentRoute, type DocumentType } from '@virtex/shared/types';

/**
 * Where a journal entry came from, and whether a person may correct or reverse it in the journal.
 *
 * An entry posted by a document — an invoice, a supplier bill, a payroll run, a goods receipt — is
 * the accounting of that document. Editing it in the journal (which this product does by reversing
 * it and posting a replacement) leaves the document saying one thing and the ledger another: the
 * invoice still owes 7,080 while its receivable now says something else, and nothing ties them back
 * together. Those entries are corrected from their document — a credit note, a void, an adjustment.
 *
 * Entries a person wrote stay theirs to correct: by hand, or through a file or a template, which only
 * carried what the person wrote.
 *
 * There were two rules: correcting allowed what a recurring template had posted and reversing did not,
 * so an accrual could be corrected and never undone (C-14, C-34). This is the only one.
 */

/** Documents that only carry what a person wrote: their entries are corrected as the person's own. */
const WRITTEN_BY_A_PERSON: ReadonlySet<DocumentType> = new Set<DocumentType>([
  'JOURNAL_ENTRY_IMPORT',
  'RECURRING_ENTRY',
  'OPENING_BALANCES',
]);

export interface EntryOrigin {
  /** True when the entry belongs to a document and must be corrected there. */
  locked: boolean;
  /** What posted it, as stored (`invoice-issued`, `payroll-run`…), or null for a manual entry. */
  reason: string | null;
  /** The document it accounts for, with its page when it has one. */
  document: { type: DocumentType; id: string; route: string | null } | null;
}

export function describeEntryOrigin(entry: {
  systemReason?: string | null;
  sourceType?: DocumentType | null;
  sourceId?: string | null;
  reversesEntryId?: string | null;
}): EntryOrigin {
  const reason = entry.systemReason ?? null;
  const document =
    entry.sourceType && entry.sourceId
      ? { type: entry.sourceType, id: entry.sourceId, route: documentRoute(entry.sourceType, entry.sourceId) }
      : null;
  return { locked: isLocked(entry), reason, document };
}

function isLocked(entry: Parameters<typeof describeEntryOrigin>[0]): boolean {
  // A reversal is the undoing of another entry: what it undid is posted again, not «un-reversed».
  if (entry.reversesEntryId) return true;
  // The system posted it before entries named their document: still a document's, just not named.
  if (!entry.sourceType) return Boolean(entry.systemReason);
  return !WRITTEN_BY_A_PERSON.has(entry.sourceType);
}
