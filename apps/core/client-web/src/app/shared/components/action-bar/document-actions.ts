import { inject } from '@angular/core';
import { AuthService } from '../../../core/services/auth';
import { NotificationService } from '../../../core/services/notification';
import { isOffered } from '../context-menu/menu-offer';
import type { MenuBlock, MenuContext, MenuItem, MenuSection } from '../context-menu/context-menu.types';

/** The bar belongs to one document, which its page already has: there is no row and no selection. */
export const DOCUMENT_CONTEXT: MenuContext = { kind: 'document', selection: [], event: new MouseEvent('click') };

/** Unsaved changes on screen: any action reloads the document and would throw them away. */
export const SAVE_FIRST: MenuBlock = { key: 'actions.save_first' };

/**
 * A document's actions, as its row in a list offers them: what can be done with it now, and what
 * undoes it apart, after a separator.
 *
 * The list and the document read the same declaration. Each used to write its own conditions on the
 * status, so a closed order could still be cancelled from both, and only one of them asked for the
 * permission.
 */
export function rowSections(actions: readonly MenuItem[]): MenuSection[] {
  const now = actions.filter((action) => !action.blocked?.(DOCUMENT_CONTEXT));
  return [
    { id: 'document', items: now.filter((action) => !action.danger) },
    { id: 'corrections', items: now.filter((action) => action.danger) },
  ];
}

/**
 * Run one of the document's own actions, asked from elsewhere (`handleDocumentIntents`): only what its
 * bar would let this person do, and with the reason on screen when it has to wait. An action that did
 * nothing and said nothing looked like a broken menu.
 *
 * Call in an injection context.
 */
export function injectDocumentActions(
  actions: () => readonly MenuItem[],
  unsaved: () => boolean = () => false,
): (id: string) => void {
  const auth = inject(AuthService);
  const notifications = inject(NotificationService);
  return (id) => {
    const action = actions().find((candidate) => candidate.id === id);
    if (!action || !isOffered(action, DOCUMENT_CONTEXT, auth)) return;
    const block = unsaved() ? SAVE_FIRST : action.blocked?.(DOCUMENT_CONTEXT);
    if (!block) {
      if (!action.disabled?.(DOCUMENT_CONTEXT)) void action.run?.(DOCUMENT_CONTEXT);
      return;
    }
    if ('key' in block) notifications.showWarning(block.key, block.params);
    else notifications.showWarning('actions.not_in_this_status');
  };
}
