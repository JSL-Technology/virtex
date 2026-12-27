#!/usr/bin/env node
/**
 * Fails the build when code takes «today» from the UTC calendar instead of a company's.
 *
 * ## Why this exists
 *
 * `new Date().toISOString().slice(0, 10)` is today in UTC. The Dominican Republic is UTC−4, so from
 * 20:00 to midnight in Santo Domingo that expression already names tomorrow. A date a company sees
 * — the day a certificate expired, the parameters of payroll in force, the date a format was first
 * filed, the rate of a tax on a given day — is a day on that company's calendar, and the server's
 * calendar is nobody's.
 *
 * The QA of 19-dic-2026 caught it on the certificate refusal (QA-26): a certificate that expired at
 * 21:00 on the 18th in Santo Domingo was refused as «venció el 2026-12-19». The same expression was
 * in the copilot's «today», the payroll parameters, the start date of the fiscal formats, the
 * identity-document types and tax rates in force, the corporate-group control and the excise
 * catalogue watch.
 *
 * The calendars to use instead (`apps/backend/api/src/app/shared/fiscal-clock.ts`):
 *
 * - `fiscalDate(timeZone, at)`: a day in a given zone.
 * - `countryToday(country)`: today for a rule of one market.
 * - `organizationToday(manager, organizationId)` (organizations contract): today for one company.
 * - `tenantToday()` (`@virtex/shared/ui-i18n`) in the browser.
 *
 * ## What it checks
 *
 * A non-test, non-migration TypeScript file under the API, the web or the POS that takes a calendar
 * part from the current instant on a clock that is not the company's:
 *
 * - **in TypeScript**: `new Date()` or `new Date(Date.now())` followed by `.toISOString()` and a cut
 *   of its year, month or day (`.slice(0, 4 | 7 | 10)`, `.substring`, `.substr`, `.split('T')[0]`);
 *   or followed by `.getFullYear()`, `.getMonth()`, `.getDate()`, `.getDay()` or their `getUTC…`
 *   forms: the runtime's zone, or UTC;
 * - **in SQL** (L-9e): `CURRENT_DATE`, `LOCALTIMESTAMP`, `'now'::date`, `now()::date`,
 *   `CURRENT_TIMESTAMP::date`, and `date_trunc('…', now())` with no zone or with the literal
 *   `'UTC'`: the database session's `TimeZone`, or UTC. A column whose default was
 *   `CURRENT_DATE` gave an account a first day nobody chose. `shared/database/company-calendar-sql`
 *   gives the bounds of the company's day and month.
 *
 * A UTC day is sometimes the point — the once-a-day key of a job that runs for every tenant at once,
 * a platform-wide daily limit, the year of a copyright line. Such a line carries
 * `server-calendar-allow` and a reason within the four lines above it.
 *
 * It reads expressions, not values: `const now = new Date(); now.getUTCFullYear()` goes through. A
 * reader of a date the caller passes in is not judged here; the company calendar it should come
 * from is the contract's (`organizationToday`, `organizationCalendar`).
 *
 *     node tools/verify/server-calendar.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIRS = ['apps/backend/api/src', 'apps/core/client-web/src', 'apps/pos/src'].map((dir) => join(ROOT, dir));
// Migrations are history: what they wrote is the schema of their day, and `down` restores it.
const MIGRATIONS = join('apps', 'backend', 'api', 'src', 'app', 'database', 'migrations');
const ALLOW = 'server-calendar-allow';
const NOW = String.raw`new\s+Date\s*\(\s*(?:Date\.now\(\s*\))?\s*\)`;
const CUT = String.raw`(?:slice|substring|substr)\(\s*0\s*,\s*(?:4|7|10)\s*\)|split\(\s*['"\x60]T['"\x60]\s*\)\s*\[\s*0\s*\]`;
const GETTER = String.raw`get(?:UTC)?(?:FullYear|Month|Date|Day)\(\s*\)`;
const SQL_NOW = String.raw`(?:now\(\s*\)|current_timestamp)`;
const PATTERNS = [
  new RegExp(String.raw`${NOW}\s*\.\s*toISOString\(\s*\)\s*\.\s*(?:${CUT})`),
  new RegExp(String.raw`${NOW}\s*\.\s*${GETTER}`),
  new RegExp(String.raw`\bCURRENT_DATE\b|\bLOCALTIMESTAMP\b|'now'\s*::\s*date|${SQL_NOW}\s*\)?\s*::\s*date\b`, 'i'),
  new RegExp(String.raw`date_trunc\(\s*'[a-z]+'\s*,\s*${SQL_NOW}\s*(?:\)|AT\s+TIME\s+ZONE\s+'(?:Etc/)?UTC')`, 'i'),
];

function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts') && !entry.endsWith('.spec.ts') && !full.includes(MIGRATIONS)) out.push(full);
  }
  return out;
}

/** The line without its `//` comment, and blank inside a block comment. */
function codeOf(lines) {
  let inBlock = false;
  return lines.map((line) => {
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
      if (pair === '//') break;
      code += line[i];
    }
    return code;
  });
}

const violations = [];
let scanned = 0;
for (const dir of SCAN_DIRS) {
  for (const file of collect(dir)) {
    scanned++;
    const raw = readFileSync(file, 'utf8').split('\n');
    codeOf(raw).forEach((code, index) => {
      if (!PATTERNS.some((pattern) => pattern.test(code))) return;
      const context = raw.slice(Math.max(0, index - 4), index + 1).join('\n');
      if (context.includes(ALLOW)) return;
      violations.push(`${relative(ROOT, file)}:${index + 1}: ${raw[index].trim()}`);
    });
  }
}

if (violations.length) {
  console.error(
    `✗ verify:server-calendar — ${violations.length} place(s) take today from the UTC calendar:\n\n` +
      violations.map((line) => `  ${line}`).join('\n') +
      `\n\nA date a company sees is a day on its calendar. Use countryToday(country) or\n` +
      `organizationToday(manager, organizationId) in the API, startOfCompanyDaySql / startOfCompanyMonthSql\n` +
      `(shared/database/company-calendar-sql) in SQL, tenantToday() in the browser, or — when\n` +
      `one UTC day is the point (a cross-tenant job's run key, a platform-wide daily limit) — say so\n` +
      `with "${ALLOW}: <reason>" within the four lines above.`,
  );
  process.exit(1);
}
console.log(`✓ verify:server-calendar — ${scanned} files; no date a company sees is cut from the UTC calendar.`);
