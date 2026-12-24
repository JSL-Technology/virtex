import { hasPermission } from '@virtex/shared/util-auth';

import type { MenuItem } from '../app/shared/components/context-menu';
import { DOCUMENT_CONTEXT } from '../app/shared/components/action-bar';

/** What a document's declaration says, in the three answers a person can get to «can I do this?». */
export interface Offer {
  /** They can press it now. */
  free: string[];
  /** It has to wait, and they are told why. */
  waiting: string[];
  /** It is not theirs, or it does not apply to this document: it is not there. */
  absent: string[];
}

export function offerOf(actions: readonly MenuItem[], held: readonly string[] = ['*']): Offer {
  const offer: Offer = { free: [], waiting: [], absent: [] };
  for (const action of actions) {
    const asked = action.permission ? [action.permission].flat() : [];
    const theirs = hasPermission([...held], asked);
    const applies = !action.visible || action.visible(DOCUMENT_CONTEXT);
    const bucket = !theirs || !applies ? offer.absent : action.blocked?.(DOCUMENT_CONTEXT) ? offer.waiting : offer.free;
    bucket.push(action.id);
  }
  return offer;
}

export function reasonOf(actions: readonly MenuItem[], id: string): unknown {
  return actions.find((action) => action.id === id)?.blocked?.(DOCUMENT_CONTEXT) ?? null;
}
