import type { Permission } from '@virtex/shared/types';
import { Logger } from '@nestjs/common';
import { hasPermission } from '@virtex/shared/util-auth';
import { ForbiddenError } from '../i18n/localized.exception';
import { PERMISSIONS } from '../shared/permissions';
import { FixedAssetEventType } from './entities/fixed-asset-event.entity';

const logger = new Logger('FixedAssetEventPermissions');

/**
 * What an event needs beyond keeping the register (audit 2026-11-07, FINB-16). A part leaving is a
 * disposal: who may dispose of assets is a permission apart from who may keep them, and a part of
 * 99 % must not be the way round it. The route's guard reads the route; this reads the event — its
 * type, from the request when it is recorded or previewed, and from the event itself when it is
 * voided, which takes it back into the books.
 */
const REQUIRED_BEYOND_MANAGE: Partial<Record<FixedAssetEventType, Permission>> = {
  [FixedAssetEventType.PARTIAL_DISPOSAL]: PERMISSIONS.FIXED_ASSETS_DISPOSE,
};

/** Whether whoever holds these permissions may record, preview or void an event of this type. */
export function mayHandleEvent(type: FixedAssetEventType, permissions: readonly string[] | null | undefined): boolean {
  const required = REQUIRED_BEYOND_MANAGE[type];
  return !required || hasPermission([...(permissions ?? [])], [required]);
}

/**
 * Refuse an event the caller may not handle — as the guard refuses a route: the detail logged, a
 * message that names no permission (H-09).
 */
export function assertMayHandleEvent(type: FixedAssetEventType, user: { id: string; permissions?: readonly string[] | null }): void {
  if (mayHandleEvent(type, user.permissions)) return;
  logger.warn(`Permission denied: user=${user.id}, missing=${REQUIRED_BEYOND_MANAGE[type]} for a ${type} event`);
  throw new ForbiddenError('auth.you_do_not_have_permission_perform');
}
