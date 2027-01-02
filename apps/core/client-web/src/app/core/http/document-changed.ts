import { HttpErrorResponse } from '@angular/common/http';
import { DOCUMENT_CHANGED_CODE } from '@virtex/shared/types';

/**
 * Whether a request was refused because the document changed since it was shown (HTTP 409,
 * `DOCUMENT_CHANGED_CODE`). The screen then reloads the document and lets the person decide again
 * on what is there now, instead of showing a generic failure.
 */
export function isDocumentChanged(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    error.status === 409 &&
    (error.error as { code?: unknown } | null)?.code === DOCUMENT_CHANGED_CODE
  );
}
