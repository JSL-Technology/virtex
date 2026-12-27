#!/usr/bin/env node
/**
 * Fails the build when code decides, on its own, which roles count in a company or who holds what.
 *
 * ## Why this exists
 *
 * A person who works for two companies holds roles in both, and `user_roles` and `roles` have no
 * row-level security: the principal is built from them before there is a tenant to filter by. What
 * keeps a role of company B from counting in company A is one condition — the role belongs to this
 * company, or to none — and it was written at fifteen places. One of them left it out: the workflow
 * engine offered as «can answer this task» somebody whose permission came from another company
 * (FU-31, audit of 27-dic-2026). Another told suspended members about the company's billing, and a
 * third decided who administers a company by the NAME of a role.
 *
 * ## What it checks
 *
 * Non-test TypeScript of the API, outside `roles/`, that:
 *
 *  1. names the `user_roles` table, or reads `roles` in SQL: ask `member-access.contract.ts`;
 *  2. gathers the permissions of several roles by hand: `permissionsIn(roles, organizationId)`;
 *  3. writes the condition again: `rolesIn`, `roleCountsHere` or `ROLE_COUNTS_SQL`.
 *
 * Writing the assignments is `users/persistence/identity-writes.ts` (`verify:identity-writes`), and
 * the entity declares the table. A line that has another reason carries `role-scope-allow` and the
 * reason, within the three lines above it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const APP = join(ROOT, 'apps', 'backend', 'api', 'src', 'app');
const ALLOW = 'role-scope-allow';

/** The owner, the only writer, the entity, and what runs once against a schema of its day. */
const OUTSIDE = [
  /^roles\//,
  /^database\/migrations\//,
  /^users\/persistence\/identity-writes\.ts$/,
  /^users\/entities\/user\.entity\/user\.entity\.ts$/,
  /^shared\/tenancy\/tenant-table-classification\.ts$/,
];

const RULES = [
  { pattern: /\buser_roles\b/, what: 'reads who holds which role on its own', use: 'roles/contracts/member-access.contract.ts' },
  { pattern: /\b(FROM|JOIN)\s+"?roles"?\b/, what: 'reads the roles table on its own', use: 'roles/contracts/member-access.contract.ts' },
  {
    pattern: /[rR]oles\b[^;]{0,60}\.flatMap\([^;]{0,60}\.permissions/s,
    what: 'gathers the permissions of several roles without saying in which company',
    use: 'permissionsIn(roles, organizationId)',
  },
  {
    pattern: /\broles?\w*\.organizationId\s*(===\s*null|\?\?\s*null)|\b(roles?|r)\.(organizationId|organization_id)\s+IS\s+NULL/i,
    what: 'writes again which roles count in a company',
    use: 'rolesIn, roleCountsHere or ROLE_COUNTS_SQL',
  },
];

function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (/\.ts$/.test(entry) && !/\.(d|spec|e2e-spec)\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

/** The text with its comments blanked, so a line number still means the same line. */
function withoutComments(text) {
  const blank = (match) => match.replace(/[^\n]/g, ' ');
  return text.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:'"`])\/\/[^\n]*/g, (match, before) => before + blank(match.slice(before.length)));
}

const failures = [];
let files = 0;
for (const file of collect(APP)) {
  const path = relative(APP, file).split(sep).join('/');
  if (OUTSIDE.some((outside) => outside.test(path))) continue;
  files += 1;
  const text = readFileSync(file, 'utf8');
  const code = withoutComments(text);
  const lines = text.split('\n');
  for (const { pattern, what, use } of RULES) {
    for (const match of code.matchAll(new RegExp(pattern.source, `g${pattern.flags}`))) {
      const line = code.slice(0, match.index).split('\n').length;
      if (lines.slice(Math.max(0, line - 4), line).some((above) => above.includes(ALLOW))) continue;
      failures.push(`apps/backend/api/src/app/${path}:${line} ${what}. Use ${use}.`);
    }
  }
}

if (failures.length) {
  console.error(`Role scope: ${failures.length} place(s) decide on their own which roles count in a company.\n`);
  for (const failure of [...new Set(failures)]) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`Role scope: ${files} files, and which roles count in a company is decided in one place.`);
