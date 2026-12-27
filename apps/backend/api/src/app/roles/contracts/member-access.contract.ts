import { hasPermission } from '@virtex/shared/util-auth';
import { likeTerm } from '../../common/database/search-term';
import { ROLE_COUNTS_SQL } from './role-scope.contract';

/** Anything that can run a parameterised query: a DataSource, an EntityManager, a QueryRunner. */
export interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

/** Somebody who works in a company today, with what they hold THERE. */
export interface CompanyMember {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  language: string | null;
  roleIds: string[];
  permissions: string[];
}

/** Which members to read. Nothing given means every member. */
export interface MemberFilter {
  ids?: readonly string[];
  /** Somebody to leave out: whoever caused the notice, whoever asks. */
  except?: string | null;
  /** Part of the name or of the e-mail. */
  search?: string | null;
  limit?: number;
}

interface MemberRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  language: string | null;
  permissions: string | null;
  role_ids: string[] | null;
}

/**
 * The people who work in a company today: a live account, and a membership that is not suspended.
 *
 * The only answer to «who is in this company, and what may they do in it» for code that runs without
 * a session — a notice, an approval, a workflow. The request pipeline builds the same answer from the
 * session. Seven queries used to ask it on their own; one counted the roles held in other companies
 * and one still told a suspended member about the company's billing (FU-31).
 */
export async function loadMembers(db: Queryable, organizationId: string, filter: MemberFilter = {}): Promise<CompanyMember[]> {
  if (filter.ids && filter.ids.length === 0) return [];
  const rows = (await db.query(
    `SELECT u.id, u."firstName" AS first_name, u."lastName" AS last_name, u.email, u.preferred_language AS language,
            held.permissions, held.role_ids
       FROM users u
       JOIN user_organizations m ON m.user_id = u.id AND m.organization_id = $1 AND m.suspended_at IS NULL
       LEFT JOIN LATERAL (
         SELECT string_agg(r.permissions, ',') AS permissions, array_agg(r.id) AS role_ids
           FROM user_roles ur
           JOIN roles r ON r.id = ur.role_id AND ${ROLE_COUNTS_SQL('r', '$1')}
          WHERE ur.user_id = u.id
       ) held ON TRUE
      WHERE u.status = 'ACTIVE'
        AND ($2::uuid[] IS NULL OR u.id = ANY($2::uuid[]))
        AND ($3::uuid IS NULL OR u.id <> $3::uuid)
        AND ($4::text IS NULL OR u."firstName" || ' ' || u."lastName" ILIKE $4 OR u.email ILIKE $4)
      ORDER BY u."firstName", u."lastName", u.id
      LIMIT $5`,
    [organizationId, filter.ids ?? null, filter.except ?? null, likeTerm(filter.search), filter.limit ?? null],
  )) as MemberRow[];
  return rows.map((row) => ({
    id: row.id,
    firstName: row.first_name ?? '',
    lastName: row.last_name ?? '',
    email: row.email,
    language: row.language,
    roleIds: row.role_ids ?? [],
    permissions: [...new Set(splitPermissions(row.permissions))],
  }));
}

/** Who holds a permission in this company, as it is now: one withdrawn a minute ago no longer counts. */
export async function membersWithPermission(
  db: Queryable,
  organizationId: string,
  permission: string,
  except: string | null = null,
): Promise<CompanyMember[]> {
  const members = await loadMembers(db, organizationId, { except });
  return members.filter((member) => hasPermission(member.permissions, [permission]));
}

/** Who holds a role in this company. */
export async function membersWithRole(
  db: Queryable,
  organizationId: string,
  roleId: string,
  except: string | null = null,
): Promise<CompanyMember[]> {
  const members = await loadMembers(db, organizationId, { except });
  return members.filter((member) => member.roleIds.includes(roleId));
}

/**
 * What makes somebody an administrator of a company: they manage its people and what each may do.
 *
 * By what they hold, never by the name of a role: a company names its roles as it likes.
 */
export const ADMINISTRATOR_CAPABILITIES = ['users:edit', 'roles:edit'] as const;

/** Whether these permissions, held in a company, make somebody its administrator. */
export function isAdministrator(permissions: readonly string[]): boolean {
  return ADMINISTRATOR_CAPABILITIES.every((capability) => hasPermission([...permissions], [capability]));
}

/** The company's administrators today, so there is somebody to ask, or somebody left in charge. */
export async function companyAdministrators(
  db: Queryable,
  organizationId: string,
  except: string | null = null,
): Promise<CompanyMember[]> {
  const members = await loadMembers(db, organizationId, { except });
  return members.filter((member) => isAdministrator(member.permissions));
}

/** A role of the company itself: the ones it may assign, and give a task or an approval to. */
export interface CompanyRole {
  id: string;
  name: string;
  isSystem: boolean;
  permissions: string[];
  /** How many people who work in the company today hold it. */
  members: number;
}

export async function loadCompanyRoles(db: Queryable, organizationId: string): Promise<CompanyRole[]> {
  const rows = (await db.query(
    `SELECT r.id, r.name, r.is_system_role, r.permissions,
            (SELECT COUNT(*)::int
               FROM user_roles ur
               JOIN users u ON u.id = ur.user_id AND u.status = 'ACTIVE'
               JOIN user_organizations m ON m.user_id = u.id AND m.organization_id = $1 AND m.suspended_at IS NULL
              WHERE ur.role_id = r.id) AS members
       FROM roles r
      WHERE r.organization_id = $1
      ORDER BY r.is_system_role DESC, r.name`,
    [organizationId],
  )) as Array<{ id: string; name: string; is_system_role: boolean; permissions: string | null; members: number }>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    isSystem: row.is_system_role,
    permissions: splitPermissions(row.permissions),
    members: Number(row.members),
  }));
}

/**
 * What one person may do and see inside one company, read as it is NOW.
 *
 * The request pipeline builds this from the session; background work (a report written at night,
 * a notice about it) has no session, and must not fall back to "everything" — that is exactly how
 * a report written by the system ends up read by somebody who could not open its sources. This is
 * the same answer the session would give: the roles the person holds in this company (plus
 * platform-level roles), and the branches they are limited to (`null` = every branch).
 */
export interface MemberAccess {
  userId: string;
  /** Active and not suspended in this company. An inactive member holds nothing. */
  active: boolean;
  permissions: string[];
  /** Branch ids the person is limited to; `null` when they see every branch. */
  branches: string[] | null;
  language: string | null;
}

export async function loadMemberAccess(db: Queryable, organizationId: string, userId: string): Promise<MemberAccess> {
  const [access] = await accessOf(db, organizationId, [userId]);
  return access ?? { userId, active: false, permissions: [], branches: [], language: null };
}

/** Active members of a company, each with what they hold. Used to decide who may be told about something. */
export async function loadMembersAccess(db: Queryable, organizationId: string): Promise<MemberAccess[]> {
  return accessOf(db, organizationId);
}

async function accessOf(db: Queryable, organizationId: string, ids?: readonly string[]): Promise<MemberAccess[]> {
  const [members, branches] = await Promise.all([
    loadMembers(db, organizationId, { ids }),
    db.query(
      `SELECT user_id, branch_id FROM user_branch_access WHERE organization_id = $1 AND ($2::uuid[] IS NULL OR user_id = ANY($2::uuid[]))`,
      [organizationId, ids ?? null],
    ) as Promise<Array<{ user_id: string; branch_id: string }>>,
  ]);
  const branchesOf = new Map<string, string[]>();
  for (const row of branches) branchesOf.set(row.user_id, [...(branchesOf.get(row.user_id) ?? []), row.branch_id]);
  return members.map((member) => ({
    userId: member.id,
    active: true,
    permissions: member.permissions,
    branches: branchesOf.get(member.id) ?? null,
    language: member.language,
  }));
}

/** Holds every one of `required` (an empty list is held by any active member). */
export function holdsAll(access: Pick<MemberAccess, 'active' | 'permissions'>, required: readonly string[]): boolean {
  if (!access.active) return false;
  return required.length === 0 || hasPermission(access.permissions, [...required]);
}

function splitPermissions(raw: string | null): string[] {
  return (raw ?? '')
    .split(',')
    .map((permission) => permission.trim())
    .filter(Boolean);
}
