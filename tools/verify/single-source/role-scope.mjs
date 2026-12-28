/**
 * Which roles count in a company, and who holds what.
 *
 * A person who works for two companies holds roles in both, and `user_roles` and `roles` have no
 * row-level security: the principal is built from them before there is a tenant to filter by. What
 * keeps a role of company B from counting in company A is one condition, and it was written at
 * fifteen places. One left it out: the workflow engine offered as «can answer this task» somebody
 * whose permission came from another company. Another told suspended members about the company's
 * billing, and a third decided who administers a company by the NAME of a role (FU-31).
 *
 * Writing the assignments is `users/persistence/identity-writes.ts` (`verify:identity-writes`).
 */
const API = 'apps/backend/api/src/app';
const MEMBERS = 'roles/contracts/member-access.contract.ts';

export const rule = {
  id: 'role-scope',
  owner: MEMBERS,
  roots: [API],
  outside: [
    /\/app\/roles\//,
    /\/database\/migrations\//,
    /\/users\/persistence\/identity-writes\.ts$/,
    /\/users\/entities\/user\.entity\/user\.entity\.ts$/,
    /\/shared\/tenancy\/tenant-table-classification\.ts$/,
  ],
  patterns: [
    { pattern: /\buser_roles\b/g, what: 'reads who holds which role on its own' },
    { pattern: /\b(FROM|JOIN)\s+"?roles"?\b/g, what: 'reads the roles table on its own' },
    {
      pattern: /[rR]oles\b[^;]{0,60}\.flatMap\([^;]{0,60}\.permissions/gs,
      what: 'gathers the permissions of several roles without saying in which company',
      use: 'permissionsIn(roles, organizationId)',
    },
    {
      pattern: /\broles?\w*\.organizationId\s*(===\s*null|\?\?\s*null)|\b(roles?|r)\.(organizationId|organization_id)\s+IS\s+NULL/gi,
      what: 'writes again which roles count in a company',
      use: 'rolesIn, roleCountsHere or ROLE_COUNTS_SQL',
    },
  ],
};
