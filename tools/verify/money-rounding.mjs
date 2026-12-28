#!/usr/bin/env node
/**
 * Fails the build when an amount is rounded anywhere but `@virtex/shared/money`.
 *
 * ## Why a checker
 *
 * `@virtex/shared/money` (the API's `common/money` re-exports it) rounds every amount the same way: half away from zero, on the exact decimal the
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
 * The two clients kept their own copies long after the API lost its last one. The till's put the tax
 * of a RD$13.25 article at 2.38 where the server charges 2.39, so that article could not be sold at
 * all: the server refuses a sale whose customer was shown another amount. They are read too now.
 *
 * In the source of the API, the web client and the till, and of the shared libraries (tests excluded): `Math.round(` whose argument multiplies or divides by a
 * power of ten, or adds `Number.EPSILON` — the shapes of a hand-rolled decimal rounding. Rounding a
 * percentage for display, or a key that is not an amount, is allowed where listed in `SANCTIONED`
 * with the reason.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIRS = [
  join(ROOT, 'apps', 'backend', 'api', 'src'),
  join(ROOT, 'apps', 'core', 'client-web', 'src'),
  join(ROOT, 'apps', 'pos', 'src'),
  join(ROOT, 'libs', 'shared'),
];
const MONEY = join('libs', 'shared', 'money', 'src', 'lib', 'money.ts');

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
    contains: 'const cents = (value: number)',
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
    contains: 'nearestExpiry) this.set(',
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
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'core', 'models', 'plan.model.ts'),
    contains: 'return Math.round(((twelveMonths',
    why: 'A whole-number discount percentage shown beside a plan, not an amount.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'core', 'tabs', 'components', 'tab-search-panel.component.ts'),
    contains: 'const seconds =',
    why: 'Seconds since a tab was opened.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'accounting', 'closing', 'checklist', 'checklist.page.ts'),
    contains: 'item.isCompleted',
    why: 'A whole-number progress percentage.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'accounting', 'data', 'fixed-assets.service.ts'),
    contains: 'Math.round(rate * 1_000_000)',
    why: 'A depreciation rate shown as a percentage, not an amount.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'accounting', 'data', 'fixed-assets.service.ts'),
    contains: 'Math.round(value * 10_000) / 1_000_000',
    why: 'A percentage typed back into a rate, not an amount.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'accounting', 'data', 'recurring-entries.service.ts'),
    contains: 'Math.round((totalCents * Number(share)) / 100)',
    why: 'Already in integer minor units: the server\'s own `allocate`, previewed (see its entry above).',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'accounting', 'entry-templates', 'entry-template-form.page.ts'),
    contains: 'Math.round(Number(line.percentage) * 10_000)',
    why: 'Percentages compared in integer ten-thousandths, not an amount.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'accounting', 'fixed-assets', 'fixed-asset-event.page.ts'),
    contains: 'fraction: Math.round(percent',
    why: 'The fraction of an asset disposed of, not an amount.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'ai', 'policy', 'ai-policy-panel.component.ts'),
    contains: 'policy.spend.monthUsd',
    why: 'A whole-number share of a budget for a progress bar.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'settings', 'shared', 'settings-section.component.ts'),
    contains: 'Math.round(Number(percent) * 100)',
    why: 'A percentage kept in basis points, not an amount.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'settings', 'system', 'ai', 'ai-settings.page.ts'),
    contains: 'credits.used / credits.limit',
    why: 'A whole-number share of a quota for a progress bar.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'workflow', 'designer', 'workflow-designer.page.ts'),
    contains: 'this.zoomPercent.set',
    why: 'The canvas zoom, as a percentage.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'workflow', 'instances', 'workflow-instances.page.ts'),
    contains: 'Math.round(minutes / 6) / 10',
    why: 'Hours elapsed, to one decimal.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'features', 'workflow', 'instances', 'workflow-instances.page.ts'),
    contains: 'Math.round(hours / 2.4) / 10',
    why: 'Days elapsed, to one decimal.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'shared', 'directives', 'percent-input.directive.ts'),
    contains: 'Math.round(fraction * 100 * 1e6)',
    why: 'A rate shown as the percentage it was typed as.',
  },
  {
    file: join('apps', 'core', 'client-web', 'src', 'app', 'shared', 'directives', 'percent-input.directive.ts'),
    contains: 'Math.round((percent / 100) * 1e8)',
    why: 'A percentage typed back into a rate.',
  },
  {
    file: join('libs', 'shared', 'ui-i18n', 'src', 'lib', 'format.service.ts'),
    contains: 'deltaMs / 1000',
    why: 'Seconds, for a relative time («hace 5 segundos»).',
  },
  // `@virtex/shared/types` depends on nothing, so it cannot call `@virtex/shared/money`: what it
  // rounds is listed here only if no tie of an amount is ever decided there.
  {
    file: join('libs', 'shared', 'types', 'src', 'lib', 'money', 'cash-denominations.contract.ts'),
    contains: 'Math.round(known.value * 100) * quantity',
    why: 'The face value of a note or coin of the catalogue, two decimals at most: only undoes the binary noise.',
  },
  {
    file: join('libs', 'shared', 'types', 'src', 'lib', 'store-devices', 'mass-units.contract.ts'),
    contains: 'MASS_UNIT_KILOGRAMS[to.toUpperCase()]) * 1e6) / 1e6',
    why: 'A weight in another unit, to the six decimals of a quantity, not an amount.',
  },
  {
    file: join('libs', 'shared', 'types', 'src', 'lib', 'store-devices', 'scale-label.contract.ts'),
    contains: 'const scaled = Math.round(value * 10 ** layout.decimals)',
    why: 'The digits of a sample label, for the settings screen and the simulator: nothing is charged by it.',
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
for (const path of SCAN_DIRS.flatMap((dir) => [...files(dir)])) {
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
    console.error(`\n✗ ${offences.length} redondeo(s) de importes fuera de @virtex/shared/money:\n`);
    for (const offence of offences) console.error(`   ${offence}`);
    console.error(
      '\n  Use roundAmount / roundToCurrency / toCents / sumAmounts / convertToCurrency de common/money en la API, y\n  roundTyped / toCents / sumAmounts de @virtex/shared/money en los clientes:' +
        '\n  redondean igual que el mayor, el e-CF y las autoridades fiscales.',
    );
  }
  if (stale.length > 0) {
    console.error('\n✗ Excepciones que ya no corresponden a ningún código (retírelas de SANCTIONED):\n');
    for (const entry of stale) console.error(`   ${entry.file}: ${entry.contains}`);
  }
  process.exit(1);
}
console.log('✓ Ningún importe se redondea fuera de @virtex/shared/money.');
