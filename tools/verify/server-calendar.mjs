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
 * A non-migration TypeScript file under the API, the web or the POS, its tests included, that takes
 * a calendar part from the current instant on a clock that is not the company's:
 *
 * - **in TypeScript**: `new Date()` or `new Date(Date.now())` followed by `.toISOString()` and a cut
 *   of its year, month or day (`.slice(0, 4 | 7 | 10)`, `.substring`, `.substr`, `.split('T')[0]`);
 *   or followed by `.getFullYear()`, `.getMonth()`, `.getDate()`, `.getDay()` or their `getUTC…`
 *   forms: the runtime's zone, or UTC;
 * - **through a name** (F-45): the current instant bound to a name — `const now = new Date()`, a
 *   class field, a default parameter — and then cut in one of those ways (`now.getFullYear()`,
 *   `toIsoDate(today)`): the returns calendar opened on the browser's year and month that way;
 * - **through a date helper** (F-45): the current instant handed to one that cuts a day or a month
 *   in UTC or in the runtime's zone — `toIsoDate(new Date())`, `toIsoMonth(…)`, `addDaysIso(…)` and
 *   the rest of `common/dates` and the web's `date.util` — also as the fallback of a value that may
 *   be missing (`toIsoDate(dto.date ?? new Date())`), which dated every annulment with no stated
 *   date on the server's UTC day;
 * - **behind a fallback** (F-50): the ISO string of the current instant inside parentheses, cut
 *   after they close — `(dto.reversalDate ?? new Date().toISOString()).slice(0, 10)`. The cut is
 *   the same, only one parenthesis further, and that is how the annulment of a debit note went on
 *   dating its reversal on the server's UTC day after the rest had moved to the company's;
 * - **a test** (F-45): a spec that takes «today» from the server's clock tests the product on a day
 *   the company is not in. From 20:00 in Santo Domingo, and all of 1 January, the two differ, and
 *   the suite failed on the date, not on the code. A test states its dates, or reads the company's
 *   (`organizationToday`, `countryToday`, `fiscalDate`, `tenantToday`);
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
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIRS = ['apps/backend/api/src', 'apps/core/client-web/src', 'apps/pos/src'].map((dir) => join(ROOT, dir));
// Migrations are history: what they wrote is the schema of their day, and `down` restores it.
const MIGRATIONS = join('apps', 'backend', 'api', 'src', 'app', 'database', 'migrations');
const ALLOW = 'server-calendar-allow';
const NOW = String.raw`new\s+Date\s*\(\s*(?:Date\.now\(\s*\))?\s*\)`;
const CUT = String.raw`(?:slice|substring|substr)\(\s*0\s*,\s*(?:4|7|10)\s*\)|split\(\s*['"\x60]T['"\x60]\s*\)\s*\[\s*0\s*\]`;
const GETTER = String.raw`get(?:UTC)?(?:FullYear|Month|Date|Day)\(\s*\)`;
const SQL_NOW = String.raw`(?:now\(\s*\)|current_timestamp)`;
// The date helpers that cut a day or a month from an instant in UTC (`common/dates`) or in the
// runtime's zone (the web's `date.util`).
const CUTTING_HELPER = String.raw`\b(?:toIsoDate|toIsoMonth|toCompactDate|toUtcDate|yearOf|monthOf|startOfMonthIso|endOfMonthIso|previousDay|nextDay|addDaysIso|addMonthsIso|endOfLastEndedMonth|monthsBetween|daysBetween)`;
const PATTERNS = [
  new RegExp(String.raw`${CUTTING_HELPER}\s*\(\s*(?:[^()]*?(?:\?\?|\|\|)\s*)?${NOW}`),
  // Directly, or with the closing parentheses of the expression it is a fallback of in between.
  new RegExp(String.raw`${NOW}\s*\.\s*toISOString\(\s*\)(?:\s*\))*\s*\.\s*(?:${CUT})`),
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
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts') && !full.includes(MIGRATIONS)) out.push(full);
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

// A name bound to the current instant — `const now = new Date()`, a class field, a default
// parameter — and then cut the same way: the calendar part is still the runtime's or UTC's.
const BOUND_TO_NOW = new RegExp(String.raw`([A-Za-z_$][\w$]*)\s*(?::\s*Date\s*)?=\s*${NOW}`, 'g');

/** The patterns that read a calendar part from a name bound to the current instant in this file. */
function boundPatterns(code) {
  const names = new Set();
  for (const line of code) for (const match of line.matchAll(BOUND_TO_NOW)) names.add(match[1]);
  return [...names].flatMap((name) => {
    const bound = name.replace(/\$/g, '\\$');
    return [
      new RegExp(String.raw`(?<![\w$.])${bound}\s*\.\s*${GETTER}`),
      new RegExp(String.raw`(?<![\w$.])${bound}\s*\.\s*toISOString\(\s*\)(?:\s*\))*\s*\.\s*(?:${CUT})`),
      new RegExp(String.raw`${CUTTING_HELPER}\s*\(\s*${bound}\s*[,)]`),
    ];
  });
}

/** The lines (1-based) of a source that take a day from the UTC calendar, allowed ones left out. */
export function serverCalendarLines(source) {
  const raw = source.split('\n');
  const code = codeOf(raw);
  const patterns = [...PATTERNS, ...boundPatterns(code)];
  const found = [];
  code.forEach((line, index) => {
    if (!patterns.some((pattern) => pattern.test(line))) return;
    const context = raw.slice(Math.max(0, index - 4), index + 1).join('\n');
    if (!context.includes(ALLOW)) found.push(index + 1);
  });
  return found;
}

function main() {
const violations = [];
let scanned = 0;
for (const dir of SCAN_DIRS) {
  for (const file of collect(dir)) {
    scanned++;
    const source = readFileSync(file, 'utf8');
    const raw = source.split('\n');
    for (const line of serverCalendarLines(source)) violations.push(`${relative(ROOT, file)}:${line}: ${raw[line - 1].trim()}`);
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
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
