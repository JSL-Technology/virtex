import { HttpErrorResponse } from '@angular/common/http';
import { DOCUMENT_CHANGED_CODE } from '@virtex/shared/types';
import { isDocumentChanged } from './document-changed';

describe('isDocumentChanged', () => {
  const response = (status: number, code?: string) => new HttpErrorResponse({ status, error: code ? { code } : null });

  it('recognises the refusal of a decision on a stale version', () => {
    expect(isDocumentChanged(response(409, DOCUMENT_CHANGED_CODE))).toBe(true);
  });

  it('does not mistake other conflicts or failures for it', () => {
    expect(isDocumentChanged(response(409, 'common.idempotency_key_in_progress'))).toBe(false);
    expect(isDocumentChanged(response(400, DOCUMENT_CHANGED_CODE))).toBe(false);
    expect(isDocumentChanged(response(409))).toBe(false);
    expect(isDocumentChanged(new Error('x'))).toBe(false);
  });
});
