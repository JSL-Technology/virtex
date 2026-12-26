import type { EntityManager } from 'typeorm';
import { Role } from '../entities/role.entity';

/**
 * The roles a person holds in one company: the company's own and the platform roles, which apply
 * in every company. What a principal for that company carries (`TokenService.buildPayload`,
 * `UserIdentityService.permissionsFor` keep the same ones).
 *
 * Run it on a connection that acts as `organizationId`. The policies of `roles` and `user_roles`
 * then show exactly these (`RoleRowSecurity1790201100000`, `UserRoleRowSecurity1790201200000`):
 * the company's assignments, and the platform ones of its members. The filter says the same in
 * SQL, so the answer does not depend on who else the connection also acts as.
 */
export function rolesHeldIn(manager: EntityManager, userId: string, organizationId: string): Promise<Role[]> {
  return manager
    .getRepository(Role)
    .createQueryBuilder('role')
    .innerJoin('user_roles', 'assignment', 'assignment.role_id = role.id AND assignment.user_id = :userId', { userId })
    .where('(role.organizationId = :organizationId OR role.organizationId IS NULL)', { organizationId })
    .orderBy('role.name', 'ASC')
    .getMany();
}
