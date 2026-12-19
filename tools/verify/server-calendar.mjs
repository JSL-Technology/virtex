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
 * A non-test TypeScript file under the API, the web or the POS that cuts the date part of the
 * current instant: `new Date()` or `new Date(Date.now())` followed by `.toISOString()` and then
 * `.slice(0, 10)`, `.substring(0, 10)`, `.substr(0, 10)` or `.split('T')[0]`. A UTC day is
 * sometimes the point — the once-a-day key of a job that runs for every tenant at once, a
 * platform-wide daily limit. Such a line carries `server-calendar-allow` and a reason within the
 * four lines above it.
 *
 *     node tools/verify/server-calendar.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIRS = ['apps/backend/api/src', 'apps/core/client-web/src', 'apps/pos/src'].map((dir) => join(ROOT, dir));
const ALLOW = 'server-calendar-allow';
const NOW = String.raw`new\s+Date\s*\(\s*(?:Date\.now\(\s*\))?\s*\)`;
const CUT = String.raw`(?:slice|substring|substr)\(\s*0\s*,\s*10\s*\)|split\(\s*['"\x60]T['"\x60]\s*\)\s*\[\s*0\s*\]`;
const PATTERN = new RegExp(String.raw`${NOW}\s*\.\s*toISOString\(\s*\)\s*\.\s*(?:${CUT})`);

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
      if (!PATTERN.test(code)) return;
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
      `organizationToday(manager, organizationId) in the API, tenantToday() in the browser, or — when\n` +
      `one UTC day is the point (a cross-tenant job's run key, a platform-wide daily limit) — say so\n` +
      `with "${ALLOW}: <reason>" within the four lines above.`,
  );
  process.exit(1);
}
console.log(`✓ verify:server-calendar — ${scanned} files; no date a company sees is cut from the UTC calendar.`);
