import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../security/principal';
import type { Viewer } from '../../shared/viewer';
import { loadBranchScope } from './branch.contract';

/** The person behind this request, with the branches they are limited to inside the active company. */
export async function loadViewer(manager: EntityManager, user: AuthenticatedUser): Promise<Viewer> {
  const scope = await loadBranchScope(manager, user.organizationId, user.id);
  return {
    organizationId: user.organizationId,
    userId: user.id,
    permissions: user.permissions ?? [],
    branches: scope.allowed,
  };
}
