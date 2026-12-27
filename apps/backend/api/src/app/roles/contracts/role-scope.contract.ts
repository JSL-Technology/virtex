/**
 * Which of a person's roles count in one company. One rule, in the three forms it is asked in.
 *
 * A role belongs to a company, and counts only there. A role with no company is a platform role
 * (support, operations): seeded, never self-assigned, and it counts everywhere.
 *
 * A person who works for two companies holds roles in both, and `user_roles` has no row-level
 * security: nothing but this rule keeps what they may do in one from counting in the other. It used
 * to be written at each of the fifteen places that needed it, and at one of them it was missing —
 * the workflow engine took somebody's role in company B for a permission in company A (FU-31).
 *
 * `verify:single-source` refuses the rule, and the `user_roles` table, anywhere else.
 */
export interface ScopedRole {
  /** `null` for a platform role. Never leave it out: a role read without it cannot be placed. */
  organizationId: string | null;
}

/** Whether a role counts in this company. */
export function roleCountsIn(role: ScopedRole, organizationId: string | null | undefined): boolean {
  // A query that forgot the column would otherwise turn every role into one of the two kinds, and
  // whichever it picked would be wrong for somebody: granting too much, or checking too little.
  if (role.organizationId === undefined) throw new Error('This role was read without the company it belongs to.');
  return role.organizationId === null || role.organizationId === organizationId;
}

/** The roles, among the ones a person holds anywhere, that count in this company. */
export function rolesIn<T extends ScopedRole>(roles: readonly T[] | null | undefined, organizationId: string | null | undefined): T[] {
  return (roles ?? []).filter((role) => roleCountsIn(role, organizationId));
}

/** What a person may do in this company, out of the roles they hold anywhere. */
export function permissionsIn(
  roles: ReadonlyArray<ScopedRole & { permissions?: readonly string[] | null }> | null | undefined,
  organizationId: string | null | undefined,
): string[] {
  return [...new Set(rolesIn(roles, organizationId).flatMap((role) => role.permissions ?? []))];
}

/** The same rule for a SQL query: `role` is the alias of `roles`, `organization` the placeholder. */
export const ROLE_COUNTS_SQL = (role: string, organization: string): string =>
  `(${role}.organization_id = ${organization} OR ${role}.organization_id IS NULL)`;

/** The same rule for a query builder's join; it reads the `:organizationId` parameter. */
export const roleCountsHere = (alias: string): string =>
  `(${alias}.organizationId = :organizationId OR ${alias}.organizationId IS NULL)`;
