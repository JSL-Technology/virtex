
import { Injectable, Logger } from '@nestjs/common';
import { Repository } from 'typeorm';
import { IPolicy } from '../../security/guards/permissions.guard';
import { AuthenticatedRequest, hasPermission } from '@virtex/shared/util-auth';
import { User } from '../../users/entities/user.entity/user.entity';
import { UserOrganization } from '../../organizations/entities/user-organization.entity';
import { RoleEnum } from '../../roles/enums/role.enum';
import { PERMISSIONS } from '../../shared/permissions';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * M-05 FIX: Correct, effective ABAC ownership/tenant policy.
 *
 * Previous implementation was inert: it compared a USER :id against the organization id
 * and checked a non-existent role name ('ADMIN' instead of 'ADMINISTRATOR'), so it always
 * returned false and only "worked" because PermissionsGuard short-circuited for wildcard
 * admins before policies ran.
 *
 * Now:
 *  - Resource-scoped routes (`:id` present, e.g. DELETE /users/:id): the target resource
 *    must belong to the caller's organization (tenant isolation / ownership).
 *  - Self-scoped routes (no `:id`, e.g. PATCH /organizations/profile): the caller must
 *    actually be an organization owner/administrator.
 */
@Injectable()
export class IsOrganizationOwnerPolicy implements IPolicy {
    private readonly logger = new Logger(IsOrganizationOwnerPolicy.name);

    constructor(
        @InjectTenantRepository(User)
        private readonly userRepository: Repository<User>,
        @InjectTenantRepository(UserOrganization)
        private readonly membershipRepository: Repository<UserOrganization>,
        private readonly db: TenantUnitOfWork,
    ) {}

    async can(user: any, request: AuthenticatedRequest): Promise<boolean> {
        const resourceId = (request.params as Record<string, string> | undefined)?.id;

        // Resource-scoped route: the target must be somebody this tenant administers.
        //
        // Authority is MEMBERSHIP, not `users.organization_id`. That column names the tenant a
        // person is currently acting in — their home tenant — and the platform's whole
        // multi-tenancy model is that one identity belongs to several. Comparing it here denied
        // exactly the case `UsersService` calls "the normal case, not an edge one": an accountant
        // whose home tenant is customer A, invited into customer B, could not be removed or
        // administered by B even though they hold a live role there and work in the data.
        //
        // `findOneByOrg`, `findMemberToAdminister` and `findAllByOrg` all resolve authority by
        // membership. This is the same question, so it gets the same answer.
        if (resourceId) {
            // tenant-scope-guard-allow: `users` es global y aquí solo se pregunta si el id nombra a
            // una persona (se lee el id y nada más). Si esta empresa puede administrarla lo decide
            // la pertenencia de abajo, consultada como la empresa del actor.
            const targetUser = await this.userRepository.findOne({
                where: { id: resourceId },
                select: ['id'],
            });

            if (targetUser) {
                // No company, no members to administer. (Without this the condition below lost its
                // `organizationId` — TypeORM drops an undefined field — and asked only whether the
                // target belonged to ANY company.)
                if (!user.organizationId) return false;
                // As the actor's company: a guard runs before the request's unit of work exists,
                // and the company's members are what it may see of the membership table (AUDIT-008).
                const allowed = await this.db.within(user.organizationId, () =>
                    this.membershipRepository.exist({
                        where: { userId: resourceId, organizationId: user.organizationId },
                    }),
                );
                if (!allowed) {
                    this.logger.warn(
                        `IsOrganizationOwnerPolicy denied: user ${user.id} (org ${user.organizationId}) attempted cross-tenant access to user ${resourceId}.`,
                    );
                }
                return allowed;
            }

            // The :id may itself be an organization id (organization-scoped routes).
            return resourceId === user.organizationId;
        }

        // Self-scoped route: require organization ownership/administration.
        return this.isOrganizationOwner(user);
    }

    private isOrganizationOwner(user: any): boolean {
        const roles: Array<{ name?: string }> = user?.roles || [];
        if (roles.some((r) => r?.name === RoleEnum.ADMINISTRATOR)) {
            return true;
        }
        // Through the shared matcher: `'settings:*'` grants `settings:edit_company` here as it does
        // at the guard, instead of only the exact string or the global wildcard.
        return hasPermission(user?.permissions ?? [], [PERMISSIONS.SETTINGS_EDIT_COMPANY]);
    }
}

// Backwards-compatible alias. `users.controller.ts` imports `IsOrganizationOwner`, while
// `organizations.controller.ts` imports `IsOrganizationOwnerPolicy`; export both names so the
// same provider class is referenced everywhere (the bare `IsOrganizationOwner` import was
// previously undefined).
export const IsOrganizationOwner = IsOrganizationOwnerPolicy;
