/**
 * La puerta de fronteras probada contra casos que debe detectar (ARQ-18, ARQ-16).
 *
 * Una regla que nunca se ha visto fallar no es una regla: la detección de entidades de esta misma
 * puerta perdía el 31 % de ellas en silencio y nadie lo notó, porque sobre el repositorio real
 * «menos violaciones» parece una buena noticia. Cada prueba arma un árbol mínimo con el defecto y
 * comprueba que la puerta lo nombra, con archivo y regla.
 *
 *     node --test tools/verify/module-boundaries.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), 'module-boundaries.mjs');

const CONFIG = `
export const MODULE_OF_FOLDER = { sales: 'ventas', ledger: 'contabilidad' };
export const ALLOWED_DEPENDENCIES = { ventas: ['contabilidad'], contabilidad: [] };
export const PUBLIC_SURFACE = [/^[^/]+\\/entities\\//, /^[^/]+\\/[^/]+\\.module(\\.ts)?$/];
export const PUBLIC_SURFACE_EXEMPT_TARGETS = [];
export const RULES = {
  FORBIDDEN_DEPENDENCY: 'forbidden-dependency',
  MODULE_CYCLE: 'module-cycle',
  PRIVATE_IMPORT: 'private-import',
  FOREIGN_ENTITY_REGISTRATION: 'foreign-entity-registration',
  CROSS_MODULE_TRANSACTION: 'cross-module-transaction',
  FORWARD_REF: 'forward-ref',
  FOREIGN_RAW_WRITE: 'foreign-raw-write',
  FOREIGN_ENTITY_IN_CONTROLLER: 'foreign-entity-in-controller',
  VENDOR_SDK_OUTSIDE_ADAPTER: 'vendor-sdk-outside-adapter',
  TESTING_HELPER_IN_PRODUCTION: 'testing-helper-in-production',
};
export const VENDOR_SDKS = [{ sdk: /^twilio$/, adapters: [/^sales\\/adapters\\//] }];
`;

const FILES = {
  // An entity hidden behind a multi-line decorator with nested parentheses: the case the old
  // regular expression lost.
  'app/ledger/entities/journal.entity.ts': `
@Index('IDX_journal_open', ['organizationId'], {
  where: '"closed_at" IS NULL',
})
@Entity({ name: 'ledger_journal' })
@Check('CHK_journal_kind', \`"kind" IN ('A', 'B')\`)
export class Journal {}
`,
  'app/sales/sales.module.ts': `
import { Journal } from '../ledger/entities/journal.entity';
@Module({ imports: [TypeOrmModule.forFeature([Journal])] })
export class SalesModule {}
`,
  'app/sales/sales.service.ts': `
export class SalesService {
  async post(manager) {
    await manager.query(\`INSERT INTO "ledger_journal" ("organization_id") VALUES ($1)\`, ['o']);
  }
}
`,
  'app/sales/sales.controller.ts': `
import { Journal } from '../ledger/entities/journal.entity';
export class SalesController {
  async show(): Promise<Journal> { return null; }
}
`,
  'app/sales/sms.ts': `import twilio from 'twilio';\nexport const client = twilio;\n`,
  'app/sales/adapters/sms.adapter.ts': `import twilio from 'twilio';\nexport const adapter = twilio;\n`,
  'app/sales/testing/seed.ts': `export const seed = (m) => m.query('DELETE FROM ledger_journal');\n`,
  'doc.md': `# Doc\n\n<!-- verify:boundaries:estado — generado por tools/verify/module-boundaries.mjs --write-doc; no editar a mano -->\n<!-- /verify:boundaries:estado -->\n`,
  'baseline.json': '{"counts":{}}\n',
  'goals.json': JSON.stringify({ phases: [{ id: 'f1', label: 'Fase 1', enforceFrom: null, limits: { 'foreign-raw-write': 0, total: 0 }, byModule: {} }] }),
};

function fixture(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'boundaries-'));
  for (const [path, content] of Object.entries({ 'config.mjs': CONFIG, ...FILES, ...overrides })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

function gate(dir, args = [], env = {}) {
  const run = spawnSync(process.execPath, [GATE, ...args], {
    env: { ...process.env, BOUNDARIES_FIXTURE: dir, ...env },
    encoding: 'utf8',
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

/** Fixes the fixture's current counts as its baseline, as `--update` does in the repository. */
function settle(dir) {
  const run = gate(dir, ['--update', '--force']);
  assert.equal(run.status, 0, run.out);
}

test('detects each new rule, naming file and target', () => {
  const dir = fixture();
  try {
    const { status, out } = gate(dir, ['--report']);
    assert.equal(status, 1, 'an empty baseline with violations is a regression');
    assert.match(out, /foreign-raw-write[\s\S]*sales\/sales\.service\.ts:\d+\s+INSERT INTO ledger_journal \(ledger\)/);
    assert.match(out, /foreign-entity-in-controller[\s\S]*sales\/sales\.controller\.ts:\d+\s+import Journal \(ledger\)/);
    assert.match(out, /vendor-sdk-outside-adapter[\s\S]*sales\/sms\.ts:\d+\s+twilio/);
    assert.doesNotMatch(out, /sales\/adapters\/sms\.adapter\.ts/, 'the declared adapter may import its SDK');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('finds an entity behind multi-line decorators (the 31 % the old scan lost)', () => {
  const dir = fixture();
  try {
    const { out } = gate(dir, ['--report']);
    assert.match(out, /foreign-entity-registration[\s\S]*sales\/sales\.module\.ts:\d+\s+Journal \(ledger\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('counts test scaffolding apart, as it does with .spec.ts', () => {
  const dir = fixture();
  try {
    const { out } = gate(dir, ['--report']);
    assert.match(out, /foreign-raw-write:spec \(1\)[\s\S]*sales\/testing\/seed\.ts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a test helper counts as a test in the import rules, and production may not import one (ARQ-01)', () => {
  const dir = fixture({
    // Test scaffolding that reaches another module's interior: a test edge, not a production one.
    'app/sales/sales.testing.ts': `import { LedgerClock } from '../ledger/clock';\nexport const salesFor = () => new LedgerClock();\n`,
    'app/ledger/clock.ts': `export class LedgerClock {}\n`,
    // And production importing that scaffolding, which is what would hide a real dependency.
    'app/sales/checkout.ts': `import { salesFor } from './sales.testing';\nexport const checkout = salesFor;\n`,
  });
  try {
    const { out } = gate(dir, ['--report']);
    assert.match(out, /private-import:spec[\s\S]*sales\/sales\.testing\.ts:\d+\s+\.\.\/ledger\/clock/);
    assert.doesNotMatch(out.split('═══ private-import:spec')[0], /sales\/sales\.testing\.ts/, 'not counted as production');
    assert.match(out, /testing-helper-in-production[\s\S]*sales\/checkout\.ts:\d+\s+\.\/sales\.testing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a goal without a date warns and does not fail', () => {
  const dir = fixture();
  try {
    settle(dir);
    const { status, out } = gate(dir);
    assert.equal(status, 0, out);
    assert.match(out, /! Fase 1: \d+ meta\(s\) por cumplir \(sin fecha de exigencia: solo aviso\)/);
    assert.match(out, /foreign-raw-write: 1 > 0 {2}\(faltan 1\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a goal blocks from its date on, and only from then', () => {
  const goals = JSON.stringify({ phases: [{ id: 'f1', label: 'Fase 1', enforceFrom: '2027-03-31', limits: { total: 0 } }] });
  const dir = fixture({ 'goals.json': goals });
  try {
    settle(dir);
    const before = gate(dir, [], { BOUNDARIES_TODAY: '2027-03-30' });
    assert.equal(before.status, 0, before.out);
    const after = gate(dir, [], { BOUNDARIES_TODAY: '2027-03-31' });
    assert.equal(after.status, 1, after.out);
    assert.match(after.out, /meta\(s\) de fase vencida\(s\) sin cumplir/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a goal per grouping applies to every grouping through "*"', () => {
  const goals = JSON.stringify({ phases: [{ id: 'f3', label: 'Fase 3', enforceFrom: '2000-01-01', limits: {}, byModule: { '*': 0 } }] });
  const dir = fixture({ 'goals.json': goals });
  try {
    settle(dir);
    const { status, out } = gate(dir);
    assert.equal(status, 1, out);
    assert.match(out, /agrupación ventas: \d+ > 0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refuses an owner map that names a folder that does not exist (ARQ-16)', () => {
  const dir = fixture({ 'config.mjs': CONFIG.replace("ledger: 'contabilidad' }", "ledger: 'contabilidad', 'batch-processes': 'contabilidad' }") });
  try {
    settle(dir);
    const { status, out } = gate(dir);
    assert.equal(status, 1, out);
    assert.match(out, /MODULE_OF_FOLDER declara carpetas que no existen: batch-processes/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('keeps the documented status table equal to the baseline (ARQ-16)', () => {
  const dir = fixture();
  try {
    settle(dir);
    assert.match(readFileSync(join(dir, 'doc.md'), 'utf8'), /\| `foreign-raw-write` \| 1 \(\+1 en pruebas\) \| 0 \|/);
    assert.equal(gate(dir).status, 0);

    writeFileSync(join(dir, 'doc.md'), readFileSync(join(dir, 'doc.md'), 'utf8').replace('| 1 (+1 en pruebas) |', '| 7 |'));
    const stale = gate(dir);
    assert.equal(stale.status, 1, stale.out);
    assert.match(stale.out, /no coincide con el baseline/);

    assert.equal(gate(dir, ['--write-doc']).status, 0);
    assert.equal(gate(dir).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
