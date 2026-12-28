import type { AuthService } from '../../../core/services/auth';
import type { MenuContext, MenuItem } from './context-menu.types';

/**
 * Whether an action belongs to this person here and now: they hold its permission and it applies to
 * the record. One answer for the menu of a row, the bar of a document and an action asked from a list.
 *
 * An action the record's state holds back (`blocked`) IS offered — to be shown with its reason.
 */
export function isOffered<C extends MenuContext>(
  item: MenuItem<C>,
  context: C,
  auth: Pick<AuthService, 'hasPermissions'>,
): boolean {
  if (item.visible && !item.visible(context)) return false;
  if (!item.permission) return true;
  return auth.hasPermissions(Array.isArray(item.permission) ? item.permission : [item.permission]);
}
