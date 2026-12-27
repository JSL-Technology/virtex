import { coversPermissions } from '@virtex/shared/util-auth';
import { ForbiddenError } from '../i18n/localized.exception';
import { AuthenticatedUser } from '../security/principal';

/** Nobody hands a program an access they do not have, nor one that would outlive them being someone else. */
export function assertMayGrant(actor: AuthenticatedUser, scopes: readonly string[]): void {
  if (actor.isImpersonating) throw new ForbiddenError('integrations.not_while_impersonating');
  const missing = scopes.find((scope) => !coversPermissions(actor.permissions, [scope]));
  if (missing) throw new ForbiddenError('integrations.scope_not_held', { scope: missing });
}
