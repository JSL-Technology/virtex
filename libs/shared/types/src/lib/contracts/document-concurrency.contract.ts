/**
 * Decisions taken on a version of a document (QA-003).
 *
 * Documents that people decide on (approve, reject) carry a `version` that changes whenever their
 * content does. A decision sends back the version its author was shown; the server refuses it with
 * HTTP 409 and this code when the document has moved on since — so nobody approves content they
 * did not read. One code for every document, so a client handles it once: reload, show what is
 * there now, let the person decide again.
 */
export const DOCUMENT_CHANGED_CODE = 'common.document_changed_since_viewed';

/** A document with an optimistic-concurrency counter. */
export interface VersionedDocument {
  readonly version: number;
}
