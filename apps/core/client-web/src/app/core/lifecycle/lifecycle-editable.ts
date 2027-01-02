import { Signal, computed, inject } from '@angular/core';
import { canTransition, isEditable } from '@virtex/shared/types';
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

/**
 * Whether a document in `status` may move to `to`, by the lifecycle the server declares and
 * enforces. A form shows an action's button when this is true — the same table the server checks,
 * so a button never offers a step the server will refuse (an «Anular» on a closed order was the
 * case that copies of the rule produced).
 *
 * Fails closed like `lifecycleEditable`: no lifecycle yet, no action offered. Call in an injection
 * context.
 */
export function lifecycleCan(documentType: string, status: () => string | null, to: string): Signal<boolean> {
  const lifecycles = inject(DocumentLifecycleService);
  void lifecycles.load();
  return computed(() => {
    const current = status();
    const lifecycle = lifecycles.get(documentType);
    return current !== null && lifecycle !== null && canTransition(lifecycle, current, to);
  });
}
