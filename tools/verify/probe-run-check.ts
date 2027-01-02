import 'reflect-metadata';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataSource } from 'typeorm';
import { eraseProbeRecords, openEraser } from './support/probe-run';

/**
 * `verify:probe-run`: a probe run erases what it created, whatever way it ends, and the residue
 * census sees what one did not (F-43). Against the real database, as the probes run.
 *
 * Each scenario is a real run in its own process (`support/probe-run-fixture.ts`), so its exit
 * status and its erasure are the ones a verifier gets; this process then looks in the database.
 */

const TS_NODE = require.resolve('ts-node/dist/bin.js');
const NAME = 'verify:probe-run';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(
    `  ${ok ? '✓' : '✗'} ${label}${!ok && detail ? `\n      ${detail}` : ''}`,
  );
}

function run(
  script: string,
  args: string[],
  env: Record<string, string> = {},
): { status: number | null; out: string } {
  const result = spawnSync(
    process.execPath,
    [
      TS_NODE,
      '-r',
      'tsconfig-paths/register',
      join(__dirname, script),
      ...args,
    ],
    {
      env: {
        ...process.env,
        TS_NODE_TRANSPILE_ONLY: 'true',
        TS_NODE_PROJECT: join(__dirname, 'tsconfig.boot.json'),
        ...env,
      },
      encoding: 'utf8',
      timeout: 180_000,
    },
  );
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const created = (out: string, kind: 'company' | 'person'): string[] =>
  [...out.matchAll(new RegExp(`^CREATED ${kind} ([0-9a-f-]{36})$`, 'gm'))].map(
    (match) => match[1],
  );

async function main(): Promise<number> {
  const owner = await openEraser(NAME);
  const companiesSeen = new Set<string>();
  const foreignPeople = new Set<string>();
  const exists = async (
    table: 'organizations' | 'users',
    id: string,
  ): Promise<boolean> =>
    (
      (await owner.query(`SELECT 1 FROM "${table}" WHERE "id" = $1`, [
        id,
      ])) as unknown[]
    ).length > 0;

  try {
    const scenario = async (name: string, env: Record<string, string> = {}) => {
      const result = run('support/probe-run-fixture.ts', [name], env);
      for (const id of created(result.out, 'company')) companiesSeen.add(id);
      return {
        ...result,
        companies: created(result.out, 'company'),
        people: created(result.out, 'person'),
      };
    };

    console.log('\nUna ejecución borra lo que creó, termine como termine');
    const passed = await scenario('passes');
    check('la que pasa termina en 0', passed.status === 0, passed.out);
    check(
      'y borra su empresa',
      passed.companies.length === 1 &&
        !(await exists('organizations', passed.companies[0])),
    );
    check(
      'y la persona de sonda de su empresa',
      passed.people.length === 1 && !(await exists('users', passed.people[0])),
    );

    const failed = await scenario('fails');
    check(
      'la que falla una comprobación termina en 1',
      failed.status === 1,
      failed.out,
    );
    check(
      'y borra su empresa igual',
      failed.companies.length === 1 &&
        !(await exists('organizations', failed.companies[0])),
    );

    const thrown = await scenario('throws');
    check(
      'la que lanza un error termina en 1',
      thrown.status === 1,
      thrown.out,
    );
    check(
      'y borra lo que adoptó antes del error',
      thrown.companies.length === 1 &&
        !(await exists('organizations', thrown.companies[0])),
    );

    console.log('\nLo que no es suyo no se borra');
    const foreign = await scenario('foreign-person');
    for (const id of foreign.people) foreignPeople.add(id);
    check(
      'adoptar una cuenta que no es de sonda hace fallar la ejecución',
      foreign.status === 1,
      foreign.out,
    );
    check(
      'y se dice por qué',
      foreign.out.includes('solo se borran cuentas de sonda'),
      foreign.out,
    );
    check(
      'y no se borra nada: ni la cuenta ni la empresa',
      foreign.people.length === 1 &&
        (await exists('users', foreign.people[0])) &&
        foreign.companies.length === 1 &&
        (await exists('organizations', foreign.companies[0])),
    );

    console.log('\nInspeccionar un fallo');
    const kept = await scenario('fails', { VERIFY_KEEP_FAILED_PROBES: 'true' });
    check(
      'con VERIFY_KEEP_FAILED_PROBES la que falla sigue fallando',
      kept.status === 1,
      kept.out,
    );
    check(
      'y conserva su empresa',
      kept.companies.length === 1 &&
        (await exists('organizations', kept.companies[0])),
    );
    check(
      'y da la orden que la borra',
      kept.companies.length === 1 &&
        kept.out.includes(
          `npm run verify:probe-residue -- erase ${kept.companies[0]}`,
        ),
      kept.out,
    );

    console.log('\nSin un dueño que pueda borrar, no se crea nada');
    const appPassword = process.env['APP_DB_PASSWORD'];
    if (!appPassword) {
      check(
        'APP_DB_PASSWORD está definido, para conectar como virtex_app',
        false,
      );
    } else {
      const refused = await scenario('passes', {
        DB_MIGRATION_USERNAME: 'virtex_app',
        DB_MIGRATION_PASSWORD: appPassword,
      });
      check(
        'como virtex_app la ejecución se rechaza',
        refused.status === 1,
        refused.out,
      );
      check('antes de crear nada', refused.companies.length === 0, refused.out);
      check(
        'y dice qué definir',
        refused.out.includes('DB_MIGRATION_USERNAME'),
        refused.out,
      );
    }

    console.log('\nEl censo ve lo que una sonda no borró');
    const dir = mkdtempSync(join(tmpdir(), 'probe-run-'));
    try {
      const census = join(dir, 'census.json');
      const recorded = run('probe-residue.ts', ['record', census]);
      check('el censo se toma', recorded.status === 0, recorded.out);
      // The kept company of the scenario above is in the census; a new one, created outside any run, is not.
      const stray = randomUUID();
      await owner.query(
        `INSERT INTO organizations (id, legal_name, slug, country, timezone, books_language)
         VALUES ($1, 'Sonda sin ejecución', $2, 'DO', 'America/Santo_Domingo', 'es')`,
        [stray, `probe-run-stray-${stray}`],
      );
      companiesSeen.add(stray);
      const caught = run('probe-residue.ts', ['check', census]);
      check(
        'una empresa nueva hace fallar la comprobación',
        caught.status === 1,
        caught.out,
      );
      check(
        'que la nombra, con la orden que la borra',
        caught.out.includes(stray) && caught.out.includes('erase'),
        caught.out,
      );
      const erased = run('probe-residue.ts', [
        'erase',
        stray,
        ...kept.companies,
      ]);
      check(
        'erase la borra, y también la conservada',
        erased.status === 0,
        erased.out,
      );
      check(
        'y ya no están',
        !(await exists('organizations', stray)) &&
          !(
            kept.companies.length &&
            (await exists('organizations', kept.companies[0]))
          ),
      );
      const unknown = run('probe-residue.ts', ['erase', randomUUID()]);
      check(
        'erase de un id que no existe no borra nada y falla',
        unknown.status === 1,
        unknown.out,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    await cleanUp(owner, [...companiesSeen], [...foreignPeople]);
    await owner.destroy();
  }

  console.log(
    failures
      ? `\n✗ ${failures} comprobación(es) fallaron.\n`
      : '\n✓ Cada ejecución borra lo que creó, y el censo ve lo que no.\n',
  );
  return failures ? 1 : 0;
}

/** Whatever a scenario left on purpose (the foreign account) or because a check above failed. */
async function cleanUp(
  owner: DataSource,
  companies: string[],
  foreignPeople: string[],
): Promise<void> {
  const left: Array<{ id: string }> = await owner.query(
    `SELECT "id" FROM "organizations" WHERE "id" = ANY($1::uuid[])`,
    [companies],
  );
  if (left.length)
    await eraseProbeRecords(owner, NAME, {
      companies: left.map((row) => row.id),
      people: [],
      signups: [],
    });
  if (foreignPeople.length)
    await owner.query(`DELETE FROM "users" WHERE "id" = ANY($1::uuid[])`, [
      foreignPeople,
    ]);
}

main().then(
  (status) => process.exit(status),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
