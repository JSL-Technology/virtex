import { DOCUMENT_CHANGED_CODE } from '@virtex/shared/types';
import { ConflictError } from '../../i18n/localized.exception';

/** Re-exported for server code; the constant itself is shared with the client. */
export { DOCUMENT_CHANGED_CODE };

/**
 * What the reader is told about the document: its number is in the message
 * (`common.document_changed_since_viewed`), so it is required.
 */
export interface DocumentDescription {
  readonly number: string;
  readonly [param: string]: unknown;
}

/** Anything with an optimistic-concurrency counter (`@VersionColumn`). */
export interface Versioned {
  version: number;
}

/**
 * Refuses a decision taken on a version of a document that is no longer the current one.
 *
 * ## Why decisions need this and ordinary saves mostly do not
 *
 * An approval is a statement about content: «I agree to spend this». If the document changed
 * between the moment the approver read it and the moment they clicked — the author withdrew it,
 * edited it and submitted it again — the click approved something the approver never saw (QA-003).
 * A lock does not help: there is no transaction spanning a person reading a screen. The version
 * they read travels with the decision instead, and the decision is refused when it no longer
 * matches.
 *
 * ## Contract
 *
 * - Call it inside the transaction that takes the decision, after reading the row with a write
 *   lock, so the check and the write cannot be separated by a concurrent change.
 * - `expected` absent means the caller did not say which version it saw. That is accepted, so
 *   older clients and server-side callers keep working; every interactive client is expected to
 *   send it.
 */
export function assertExpectedVersion(
  document: Versioned,
  expected: number | null | undefined,
  describe: DocumentDescription,
): void {
  if (expected === undefined || expected === null) return;
  if (!Number.isInteger(expected) || expected < 1) {
    throw new ConflictError(DOCUMENT_CHANGED_CODE, { ...describe, expected, current: document.version }, DOCUMENT_CHANGED_CODE);
  }
  if (Number(document.version) !== expected) {
    throw new ConflictError(
      DOCUMENT_CHANGED_CODE,
      { ...describe, expected, current: Number(document.version) },
      DOCUMENT_CHANGED_CODE,
    );
  }
}
