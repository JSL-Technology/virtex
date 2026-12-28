#!/usr/bin/env node
/**
 * Fails the build when code decides whether somebody HOLDS a permission without the shared matcher.
 *
 * ## Why this exists
 *
 * Holding a permission has one definition, in `libs/shared/util-auth`: `hasPermission` for the ones
 * the code names and `coversPermissions` for the ones stored in data. `'*'` holds every tenant permission, `'sales:*'` holds every `sales:` one, and a `platform:` permission is held
 * only by itself. The guard and the browser use it. Code that asks the same question with
 * `permissions.includes(x)` gets a different answer, and it did, three times:
 *
 * - `ReturnsService.generate` refused the IR-3, the SUIR and the Novedades to the tenant
 *   administrator with a 403 naming `payroll:view` (QA-12, 19-dic-2026).
 * - `IsOrganizationOwnerPolicy` refused a role holding `settings:*`.
 * - `HcmController.redact` masked the cédula and the bank account from a role holding `hcm:*`.
 *
 * Each passed the guard and failed one line later, because the guard and the line disagreed about
 * what holding means.
 *
 * ## What it checks
 *
 * A non-test TypeScript file under the API, the web or the POS that calls `.includes(` or
 * `.indexOf(` on a list of permissions (a name ending in `permissions`/`Permissions`, or `held`).
 * Comparing exactly is sometimes the point: inspecting what a ROLE contains, or the platform tier,
 * whose permissions no wildcard grants. Such a line carries `permission-matcher-allow` and a reason
 * within the four lines above it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIRS = ['apps/backend/api/src', 'apps/core/client-web/src', 'apps/pos/src'].map((dir) => join(ROOT, dir));
const ALLOW = 'permission-matcher-allow';
const PATTERN = /\b(\w*[pP]ermissions|held)\s*\??\s*\.\s*(includes|indexOf)\s*\(/;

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
for (const dir of SCAN_DIRS) {
  for (const file of collect(dir)) {
    const rel = relative(ROOT, file);
    if (rel.endsWith(join('util-auth', 'src', 'lib', 'permissions.util.ts'))) continue;
    const raw = readFileSync(file, 'utf8').split('\n');
    codeOf(raw).forEach((code, index) => {
      if (!PATTERN.test(code)) return;
      if (raw.slice(Math.max(0, index - 4), index + 1).join('\n').includes(ALLOW)) return;
      violations.push({ file: rel, line: index + 1, code: code.trim() });
    });
  }
}

if (violations.length) {
  console.error(`\n✗ permission-matcher: ${violations.length} place(s) decide holding a permission by hand.\n`);
  for (const violation of violations) console.error(`  ${violation.file}:${violation.line}\n    ${violation.code}`);
  console.error(
    "\n  Use hasPermission(held, [required]) from '@virtex/shared/util-auth', so '*' and 'module:*' count\n" +
      '  as they do at the guard and in the browser. If the exact comparison is the point (what a role\n' +
      `  contains, or the platform tier), mark the line with \`${ALLOW}: <reason>\`.\n`,
  );
  process.exit(1);
}
console.log('✓ permission-matcher: every permission check goes through the shared matcher.');
