import { Signal, computed, inject } from '@angular/core';
import { isEditable } from '@virtex/shared/types';
import { DocumentLifecycleService } from './document-lifecycle.service';

/**
 * Whether a document in `status` may be edited, by the lifecycle the server declares (QA-003).
 *
 * Forms used to restate the rule (`status === 'DRAFT'`), and the copy drifted from the server's:
 * an order awaiting approval looked editable here while the server — rightly — refused the save.
 * This reads the same declaration the server enforces (`LifecycleStage.editable`).
 *
 * Fails closed: until the declared lifecycles have loaded (or if they cannot), an existing document
 * reads as not editable. Showing a form that the server would refuse is the failure this removes;
 * the server stays the authority either way. A document not yet saved (`status` null) is editable.
 *
 * Call in an injection context (a field initialiser).
 */
export function lifecycleEditable(documentType: string, status: () => string | null): Signal<boolean> {
  const lifecycles = inject(DocumentLifecycleService);
  void lifecycles.load();
  return computed(() => {
    const current = status();
    if (current === null) return true;
    const lifecycle = lifecycles.get(documentType);
    return lifecycle !== null && isEditable(lifecycle, current);
  });
}
