#!/usr/bin/env node
/**
 * Fails the build when a subscription is written anywhere but `SubscriptionsService`
 * (docs/arquitectura/02 §6; ADR-0005).
 *
 * ## Why this exists
 *
 * Seven places assigned `organization.plan`: the paid signup, the development grant, a
 * subsidiary's creation, the browser's return from checkout, two webhook handlers and the
 * simulated provider. None of them wrote `organization_subscription_history`. The only method
 * that did was called by nothing, so the table that answers «what was this customer on, and since
 * when» was empty in every environment while plans kept changing. The one webhook that should
 * have changed a plan, when the customer changed it at the payment provider, never did.
 *
 * Since M4 (`SubscriptionsInControlPlane1789920000000`) a subscription belongs to the
 * organization:
 * - `control_plane.subscriptions` holds the product, plan, state and the provider's references;
 * - `control_plane.product_enablements` says which subscription each company works under.
 *
 * `SubscriptionsService` is the one writer. It:
 * - moves the plan;
 * - records the provider's state;
 * - enables a company;
 * - carries a contract across a move.
 *
 * For every company a change reaches, it writes the history row as that company's tenant, in the
 * caller's transaction. Billing state reaches it through `BillingStateService`. The database
 * refuses a direct write to the seven columns `organizations` still derives from there. This
 * check keeps everything else from growing a second door.
 *
 * ## What it flags, outside the writer and the migrations
 *
 * - An assignment to `.plan` or `.planId`, and an object literal that hands out a plan id
 *   (`planId: parent.planId`, `{ planId: plan.id }`).
 * - A TypeORM write of `Subscription`, `ProductEnablement` or `OrganizationSubscriptionHistory`:
 *   `save`, `insert`, `update`, `upsert`, `delete`, `remove`, `softDelete`, `increment` or
 *   `decrement` with the entity, `create(Entity, …)` and `new Entity(`.
 * - A repository of one of them (`@InjectRepository`, `getRepository`). Reads go through
 *   `ProductEntitlementsReader` or the service.
 * - SQL that inserts, updates or deletes rows of those three tables.
 * - SQL that sets one of the derived columns on `organizations`.
 *
 * Test support under `common/database/testing/` sets up its scenarios by writing these rows
 * directly. It is skipped only because no runtime file imports it, which this check also checks.
 * The other `testing/` directories, which the API's build excludes too (`tsconfig.app.json`), may
 * import it; they are still read for writes, and a runtime file may import none of them, so no
 * helper can carry a scenario writer into the application.
 * Annotate a genuine exception with `subscription-writes-allow` and say why.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIR = join(ROOT, 'apps', 'backend', 'api', 'src', 'app');
const ALLOW = 'subscription-writes-allow';
const WRITER = join('control-plane', 'subscriptions', 'subscriptions.service.ts');
const MIGRATIONS = join('database', 'migrations') + sep;
const TEST_SUPPORT = join('common', 'database', 'testing') + sep;
/** The directories `tsconfig.app.json` leaves out of the API's build. */
const TEST_ONLY = sep + 'testing' + sep;

const ENTITIES = 'Subscription|ProductEnablement|OrganizationSubscriptionHistory';
const TABLES = String.raw`"?control_plane"?\s*\.\s*"?(?:subscriptions|product_enablements)"?|"?organization_subscription_history"?`;
const DERIVED_COLUMNS = [
  'plan_id',
  'subscription_status',
  'subscription_period_start',
  'subscription_period_end',
  'grace_period_end',
  'external_customer_id',
  'external_subscription_id',
].join('|');

const PATTERNS = [
  { pattern: /\.(?:plan|planId)\s*=(?!=)/, what: 'assigns a plan to an object' },
  { pattern: /\bplanId\s*:\s*[A-Za-z_$][\w$.]*(?:\.id|Id)\b/, what: 'hands out a plan id in an object literal' },
  {
    pattern: new RegExp(String.raw`\.(?:save|insert|update|upsert|delete|remove|softDelete|increment|decrement|create)\(\s*(?:${ENTITIES})\b`),
    what: 'writes a subscription, an enablement or a history row through TypeORM',
  },
  { pattern: new RegExp(String.raw`\bnew\s+(?:${ENTITIES})\s*\(`), what: 'builds a subscription, an enablement or a history row' },
  {
    pattern: new RegExp(String.raw`(?:InjectRepository|getRepository)\(\s*(?:${ENTITIES})\b`),
    what: 'holds a repository that can write subscriptions',
  },
  {
    pattern: new RegExp(String.raw`(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:${TABLES})`, 'i'),
    what: 'writes a subscription, an enablement or a history row in SQL',
  },
  {
    pattern: new RegExp(String.raw`UPDATE\s+"?organizations"?\s+SET\b[^;]*\b(?:${DERIVED_COLUMNS})\b`, 'i'),
    what: 'sets a column organizations derives from the control plane, in SQL',
  },
];

/** A runtime file that imports test support would ship the scenario writers above. */
const IMPORTS_TEST_SUPPORT = /(?:from|import|require)\s*\(?\s*['"]\.[^'"]*\/testing(?:\/[^'"]*)?['"]/;

function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts') && !entry.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

/**
 * Each line with its comments removed, so a sentence about `organization.plan` is not a write.
 * Template literals are kept: they hold the SQL this check reads.
 */
function stripComments(source) {
  const out = [];
  let inBlock = false;
  for (const line of source.split('\n')) {
    let code = '';
    for (let i = 0; i < line.length; i++) {
      const pair = line[i] + (line[i + 1] ?? '');
      if (inBlock) {
        if (pair === '*/') {
          inBlock = false;
          i++;
        }
        continue;
      }
      if (pair === '/*') {
        inBlock = true;
        i++;
        continue;
      }
      if (pair === '//' && line[i - 1] !== ':') break;
      code += line[i];
    }
    out.push(code);
  }
  return out;
}

/**
 * A write can span lines: `manager.update(\n  Subscription, …)`, or SQL whose table sits below
 * its keyword. Each pattern runs over the whole file, comments removed, and a match is reported
 * once, on the line where it starts. When two patterns match on one line, the first one listed
 * names it.
 */
function findings(lines) {
  const text = lines.join('\n');
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const lineOf = (position) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= position) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const found = new Map();
  for (const { pattern, what } of PATTERNS) {
    for (const match of text.matchAll(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`))) {
      const index = lineOf(match.index);
      if (!found.has(index)) found.set(index, what);
    }
  }
  return [...found].sort(([a], [b]) => a - b).map(([index, what]) => ({ index, what }));
}

const violations = [];
for (const file of collect(SCAN_DIR)) {
  const rel = relative(ROOT, file);
  const source = readFileSync(file, 'utf8');
  const inTestSupport = rel.includes(TEST_SUPPORT);

  if (!rel.includes(TEST_ONLY) && IMPORTS_TEST_SUPPORT.test(source)) {
    const line = source.split('\n').findIndex((text) => IMPORTS_TEST_SUPPORT.test(text));
    violations.push({ file: rel, line: line + 1, what: 'runtime code imports test support', code: source.split('\n')[line].trim() });
  }
  if (rel.endsWith(WRITER) || inTestSupport) continue;
  // A migration is history; it is not a way to change a customer's subscription at run time.
  if (rel.includes(MIGRATIONS)) continue;

  const raw = source.split('\n');
  const code = stripComments(source);
  for (const { index, what } of findings(code)) {
    const context = raw.slice(Math.max(0, index - 6), index + 1).join('\n');
    if (context.includes(ALLOW)) continue;
    violations.push({ file: rel, line: index + 1, what, code: code[index].trim() });
  }
}

if (violations.length) {
  console.error(`\n✗ subscription-writes: ${violations.length} place(s) write a subscription outside SubscriptionsService.\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} — ${v.what}`);
    console.error(`    ${v.code}`);
  }
  console.error(
    '\n  A subscription is written by SubscriptionsService, inside the transaction that changes it:\n' +
      '    subscribe, enableUnder, changePlan, subscriptionForBilling, recordProviderState, carryAcross.\n' +
      '  It writes the history row of every company the change reaches, as that company. Invalidating\n' +
      '  the cache is the caller\'s, after the commit. Billing state goes through BillingStateService;\n' +
      '  reads go through ProductEntitlementsReader. A genuine exception is annotated with\n' +
      `  \`${ALLOW}\`, with the reason.\n`,
  );
  process.exit(1);
}
console.log('✓ subscription-writes: every subscription, enablement and history row is written by SubscriptionsService.');
