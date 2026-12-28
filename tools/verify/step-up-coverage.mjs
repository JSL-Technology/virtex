#!/usr/bin/env node
/**
 * Fails the build when a route guarded by a sensitive permission does not also demand step-up.
 *
 * ## Why this exists
 *
 * Step-up was declared route by route, and route by route it drifted: payslips asked for it while
 * the salary history and the bank account of the same employee did not; approving payroll asked
 * for it while paying a supplier or moving money between banks did not. The level of a control is
 * set by its weakest route, so "which permissions are sensitive" is written down HERE, once, and
 * every route that uses one of them must re-authenticate.
 *
 * A permission is listed with the methods it is sensitive for: some are sensitive to read
 * (compensation, sensitive personal data), others only to change (a bank account).
 *
 * A route that is deliberately exempt carries `step-up-exempt:` with the reason, within the
 * decorators above it.
 *
 * ## The prompt says what it authorises (auditoría V-37)
 *
 * The client keeps one table with every protected route (`step-up-actions.ts`). This compares it with
 * the controllers in both directions and requires, for each action, its text in every language and —
 * when the action shows data — a caller that supplies it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIR = join(ROOT, 'apps', 'backend', 'api', 'src', 'app');
const EXEMPT = 'step-up-exempt:';

const ALL = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE'];

/** Permission constant → the HTTP methods for which it demands a fresh proof of identity. */
const SENSITIVE = {
  // Money leaving or moving.
  PAYROLL_APPROVE: WRITES,
  PAYROLL_PAY: WRITES,
  ACCOUNTS_PAYABLE_PAY: WRITES,
  TREASURY_TRANSFER: WRITES,
  TREASURY_MANAGE_ACCOUNTS: WRITES,
  BILLING_MANAGE: WRITES,
  // What people are paid, and their most sensitive personal data.
  PAYROLL_VIEW_COMPENSATION: ALL,
  PAYROLL_EDIT_COMPENSATION: ALL,
  PAYROLL_PARAMETERS_MANAGE: WRITES,
  HCM_VIEW_SENSITIVE: ALL,
  // Power over other people's accounts and over the authorization graph.
  USERS_IMPERSONATE: ALL,
  USERS_CREATE: ['POST'],
  USERS_EDIT: ['PATCH', 'PUT', 'POST'],
  USERS_DELETE: WRITES,
  USERS_MANAGE_STATUS: WRITES,
  USERS_PASSWORD_RESET: WRITES,
  USERS_FORCE_LOGOUT: WRITES,
  USERS_SESSIONS_FORENSICS: ALL,
};

const ROUTE = /@(Get|Post|Put|Patch|Delete)\(/;
const HANDLER = /^\s*(?:async\s+)?[a-zA-Z_$][\w$]*\s*\(/;

function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (entry.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

const violations = [];
/** `METHOD path` → scope, for every route that demands step-up. */
const guarded = new Map();
for (const file of collect(SCAN_DIR)) {
  const rel = relative(ROOT, file);
  const lines = readFileSync(file, 'utf8').split('\n');
  const classHeader = lines.slice(0, lines.findIndex((l) => /export class/.test(l)) + 1).join('\n');
  const classStepUp = /RequireStepUp\(|@StepUp\(/.test(classHeader);
  const base = classHeader.match(/@Controller\(\s*'([^']*)'/)?.[1] ?? '';

  lines.forEach((line, index) => {
    const route = line.match(ROUTE);
    if (!route) return;
    const method = route[1].toUpperCase();

    // The decorator block: from this route decorator down to the handler signature, plus the
    // decorators stacked above it up to the previous blank line or closing brace.
    let end = index;
    while (end < lines.length - 1 && !HANDLER.test(lines[end]) ) end++;
    let start = index;
    while (start > 0 && lines[start - 1].trim() !== '' && !/^\s*}/.test(lines[start - 1])) start--;
    const block = lines.slice(start, end + 1).join('\n');

    const scope = `${block}\n${classHeader}`.match(/(?:RequireStepUp|@StepUp)\(\s*StepUpScope\.(\w+)/)?.[1];
    if (scope) {
      const path = lines.slice(index, end + 1).join('\n').match(/@(?:Get|Post|Put|Patch|Delete)\(\s*'([^']*)'/)?.[1] ?? '';
      guarded.set(`${method} ${[base, path].filter(Boolean).join('/')}`, scope);
    }

    const permissions = [...block.matchAll(/PERMISSIONS\.([A-Z_]+)/g)].map((m) => m[1]);
    const demanded = permissions.filter((p) => SENSITIVE[p]?.includes(method));
    if (!demanded.length) return;

    const hasStepUp = classStepUp || /RequireStepUp\(|@StepUp\(/.test(block);
    if (hasStepUp || block.includes(EXEMPT)) return;
    violations.push({ file: rel, line: index + 1, method, permissions: demanded });
  });
}

if (violations.length) {
  console.error(`\n✗ step-up-coverage: ${violations.length} sensitive route(s) do not re-authenticate.\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} — ${v.method} guarded by ${v.permissions.join(', ')}`);
  }
  console.error(
    '\n  Add @RequireStepUp(scope) (or @UseGuards(StepUpGuard) + @StepUp(scope)). If the route is\n' +
      `  genuinely exempt, say why with \`${EXEMPT} <reason>\` above it.\n`,
  );
  process.exit(1);
}
console.log('✓ step-up-coverage: every route behind a sensitive permission re-authenticates.');

// ── What the prompt says ────────────────────────────────────────────────────────────────────────

const CLIENT = join(ROOT, 'apps', 'core', 'client-web', 'src', 'app');
const TABLE = join(CLIENT, 'core', 'services', 'step-up-actions.ts');
const texts = JSON.parse(readFileSync(join(ROOT, 'libs', 'shared', 'locales', 'src', 'base', 'auth.json'), 'utf8'));

const actions = [
  ...readFileSync(TABLE, 'utf8').matchAll(/^ {2}(\w+): \{ route: '([^']+)', scope: StepUpScope\.(\w+), shows: \[([^\]]*)\] \},$/gm),
].map(([, id, route, scope, shows]) => ({ id, route, scope, shows: [...shows.matchAll(/'(\w+)'/g)].map((m) => m[1]) }));

const supplied = new Set();
(function scan(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) scan(full);
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') && full !== TABLE) {
      for (const [, id] of readFileSync(full, 'utf8').matchAll(/\bauthoriz(?:ing|ation)\(\s*'(\w+)'/g)) supplied.add(id);
    }
  }
})(CLIENT);

const problems = [];
const listed = new Map(actions.map((action) => [action.route, action]));
for (const [route, scope] of guarded) {
  const action = listed.get(route);
  if (!action) problems.push(`${route} asks for the password and STEP_UP_ACTIONS does not name it`);
  else if (action.scope !== scope) problems.push(`${action.id}: the server asks for ${scope}, the table says ${action.scope}`);
}
for (const { id, route, shows } of actions) {
  if (!guarded.has(route)) problems.push(`${id}: no server route is «${route}» with step-up`);
  for (const key of [`auth.step_up.action.${id}`, ...shows.map((name) => `auth.step_up.detail.${name}`)]) {
    const missing = ['es', 'en', 'pt'].filter((language) => !texts[key]?.[language]?.trim());
    if (missing.length) problems.push(`${key} has no text in ${missing.join(', ')}`);
  }
  if (shows.length && !supplied.has(id)) problems.push(`${id}: nobody supplies its data (${shows.join(', ')})`);
}

if (problems.length) {
  console.error(`\n✗ step-up-coverage: the prompt does not say what it authorises.\n`);
  for (const problem of new Set(problems)) console.error(`  ${problem}`);
  console.error(`\n  The table is ${relative(ROOT, TABLE)}; the texts, libs/shared/locales/src/base/auth.json.\n`);
  process.exit(1);
}
console.log(`✓ step-up-coverage: the prompt names what it authorises on the ${guarded.size} protected routes.`);
