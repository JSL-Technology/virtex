#!/usr/bin/env node
/**
 * Fails the build when an amount is rounded anywhere but `common/money`.
 *
 * ## Why a checker
 *
 * `common/money` rounds every amount the same way: half away from zero, on the exact decimal the
 * double meant (fifteen significant digits), in integer minor units. The audit of 2026-10-31
 * (IMP-01) replaced eight copies of `Math.round((x + Number.EPSILON) * 100) / 100` with it, and
 * by 2026-12-13 twenty had grown back (mission A-01): in the PDF renderer, the quotes' base-currency
 * total, supplier-bill capture, journal views, a market kit and the Mexican returns. Each looks
 * harmless and each is wrong at a tie: `1.005` is stored as `1.00499…`, so `Math.round(x * 100)`
 * prints 1.00 where the ledger, the e-CF and every tax authority say 1.01, and `Math.round` breaks
 * ties toward +∞, so a refund and the sale it mirrors round to different sizes.
 *
 * A comment saying "use common/money" was already in the code. Prose cannot hold an invariant;
 * this can.
 *
 * ## What it flags
 *
 * In the API's own source (tests excluded): `Math.round(` whose argument multiplies or divides by a
 * power of ten, or adds `Number.EPSILON` — the shapes of a hand-rolled decimal rounding. Rounding a
 * percentage for display, or a key that is not an amount, is allowed where listed in `SANCTIONED`
 * with the reason.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIR = join(ROOT, 'apps', 'backend', 'api', 'src');
const MONEY = join('apps', 'backend', 'api', 'src', 'app', 'common', 'money.ts');

/** `file:line-text` fragments that are not amounts, each with why. */
const SANCTIONED = [
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'ai', 'close', 'close-assistant.service.ts'),
    contains: 'progress:',
    why: 'A whole-number progress percentage for a progress bar, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'ai', 'cashflow', 'scenario-comparison.builder.ts'),
    contains: 'const percent',
    why: 'A whole-number percentage shown beside a scenario, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'ai', 'cashflow', 'cashflow-plan.builder.ts'),
    contains: 'const percent',
    why: 'A whole-number percentage shown beside a plan, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'ai', 'gateway', 'ai-gateway.service.ts'),
    contains: 'Math.round(n * 100)',
    why:
      'A lookup key matching the figures quoted by a generated answer against the facts it was ' +
      'given; nothing is stored or shown. It must not throw on an arbitrary number in free text, ' +
      'which `toCents` does past its exact range.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'journal-entries', 'journal-entry-templates.service.ts'),
    contains: 'Math.round((totalCents * Number(share)) / 100)',
    why:
      'Already in integer minor units: a percentage share of a total in cents, with the last line ' +
      'taking the remainder so the shares add up exactly.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'ai', 'data-quality', 'duplicate-matching.ts'),
    contains: 'score: Math.round(score',
    why: 'A similarity score between 0 and 1 for ranking duplicate candidates, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'collections', 'collection-priority.ts'),
    contains: 'priority: Math.round(priority',
    why: 'A ranking weight for the collections queue, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'collections', 'collection-priority.ts'),
    contains: 'pBy30: Math.round(p30',
    why: 'A probability of payment within thirty days, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'common', 'uploads', 'upload-policy.ts'),
    contains: '(bytes / MB)',
    why: 'A file size in megabytes for an error message, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'einvoicing', 'regimes', 'ec', 'sri.builder.ts'),
    contains: 'const percent = Math.round(rate * 100)',
    why: "The SRI's whole-number rate code for a tax rate (0.15 → 15), not an amount.",
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'einvoicing', 'services', 'signing-trust-store.check.ts'),
    contains: 'nearestExpirySeconds',
    why: 'Seconds until a certificate expires, for a metric.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'journal-entries', 'journal-entry-templates.service.ts'),
    contains: 'Math.round(Number(line.percentage) * 10_000)',
    why: 'Percentages compared in integer ten-thousandths to check that they add up to 100, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'notifications', 'listeners', 'ai-notifications.listener.ts'),
    contains: 'percent: Math.round(probability * 100)',
    why: 'A probability shown as a whole percentage in a notification, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'payroll', 'services', 'payroll-calculation.service.ts'),
    contains: 'Math.round(Number(rate ?? 0) * 100 * 1000) / 1000}%',
    why: 'A contribution rate printed as a percentage label, not an amount.',
  },
  {
    file: join('apps', 'backend', 'api', 'src', 'app', 'reconciliation', 'reconciliation.service.ts'),
    contains: 'probability: Math.round(best.probability',
    why: 'A match probability shown beside a reconciliation suggestion, not an amount.',
  },
];

const ROUNDING = /Math\.round\(([^;]*?)(\*\s*1e?\d|\/\s*1e?\d|\*\s*10{2,}|\/\s*10{2,}|Number\.EPSILON)/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === 'node_modules' || name === 'migrations') continue;
      yield* files(path);
    } else if (name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts')) {
      yield path;
    }
  }
}

const offences = [];
const used = new Set();
for (const path of files(SCAN_DIR)) {
  const file = relative(ROOT, path);
  if (file === MONEY) continue;
  const lines = readFileSync(path, 'utf8').split('\n');
  lines.forEach((text, index) => {
    if (!ROUNDING.test(text)) return;
    const allowed = SANCTIONED.findIndex((entry) => entry.file === file && text.includes(entry.contains));
    if (allowed >= 0) {
      used.add(allowed);
      return;
    }
    offences.push(`${file.split(sep).join('/')}:${index + 1}  ${text.trim()}`);
  });
}

const stale = SANCTIONED.filter((_, index) => !used.has(index));

if (offences.length > 0 || stale.length > 0) {
  if (offences.length > 0) {
    console.error(`\n✗ ${offences.length} redondeo(s) de importes fuera de common/money:\n`);
    for (const offence of offences) console.error(`   ${offence}`);
    console.error(
      '\n  Use roundAmount / roundToCurrency / toCents / sumAmounts / convertToCurrency de common/money:' +
        '\n  redondean igual que el mayor, el e-CF y las autoridades fiscales.',
    );
  }
  if (stale.length > 0) {
    console.error('\n✗ Excepciones que ya no corresponden a ningún código (retírelas de SANCTIONED):\n');
    for (const entry of stale) console.error(`   ${entry.file}: ${entry.contains}`);
  }
  process.exit(1);
}
console.log('✓ Ningún importe se redondea fuera de common/money.');
