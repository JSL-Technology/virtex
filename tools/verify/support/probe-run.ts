import { DataSource } from 'typeorm';
import { AppDataSource } from '../../../apps/backend/api/src/app/database/data-source';
import { uniqueTestTaxId } from '../../../apps/backend/api/src/app/common/database/testing/test-tax-identifier';
import type {
  ErasedRecords,
  TestRecords,
} from '../../../apps/backend/api/src/app/common/database/testing/test-record-eraser';
import { eraseTestRecords } from '../../../apps/backend/api/src/app/organizations/testing/test-erasure';

/**
 * One verification run, and the erasure of everything it created when it ends (F-43).
 *
 * A probe proves the product on a real database, so it creates real things: a company through the
 * signup, its chart and taxes, issued documents, the people who sign in. It used to leave all of it
 * behind. After a few weeks `virtex_appv` held 640 companies, 431 probe accounts and 212 open
 * signups. The only cleanup (`purgeProbeAccounts`, now gone) ran before a probe and released the
 * tax identifier of every probe's company, including the companies of a probe still running beside
 * it: `verify:load` lost its RNC half way through and numbered 57 of 300 sales.
 *
 * A run now names what it creates (`adopt`, `adoptPerson`, `adoptSignup`). When it ends (passed,
 * failed or thrown) it erases exactly that, and nothing else, so two runs side by side leave each
 * other alone. The probe people of its companies go with them once they belong to no other company.
 * The erasure is checked: a company still there afterwards fails the run, instead of surfacing as a
 * duplicate in some later one.
 *
 * Erasing a company is not the application's to do. It needs the retention exception
 * (`TenantFiscalRetentionByDefault1790133500000`) and reaches every company's rows, so it runs as
 * the schema's owner (`DB_MIGRATION_USERNAME`, the connection `data-source.ts` defines), like the
 * `admin` of the integration suites. A run that could not erase what it creates is refused before
 * it creates anything.
 */
export interface ProbeRun {
  readonly name: string;
  /** A company this run created. Returns its id, so a creation reads `run.adopt((await create()).id)`. */
  adopt(organizationId: string): string;
  /** A person this run created who is not one of its companies' people: someone who never finished a signup, say. */
  adoptPerson(userId: string): string;
  /** A signup this run opened (`pending_registrations`). A completed one is gone already; an abandoned one would wait an hour for the sweep. */
  adoptSignup(registrationId: string): string;
  /**
   * A company identifier of `country` that no company holds: drawn at random (`uniqueTestTaxId`,
   * the draw the integration suites use) and drawn again while one does. The identity a run signs
   * up with is its own, so it needs nobody else's released.
   */
  unusedTaxId(country: string): Promise<string>;
  /**
   * The company that holds `taxId` in `country`, if any: for a probe whose point is a given
   * identifier (how it is stored, which two do not collide), which cannot draw one. Held by a
   * company of another run, the probe says so, rather than reporting the product's index as the
   * fault or releasing someone else's company.
   */
  holderOf(
    taxId: string,
    country: string,
  ): Promise<{ id: string; legalName: string } | null>;
  /**
   * Writes a fixture as the schema's owner: what a probe arranges before it checks (two companies
   * and a person in both, say, which no door of the application creates in one step), never what it
   * checks. The probe still adopts what it arranges; this only writes.
   */
  arrange(sql: string, parameters?: unknown[]): Promise<void>;
}

/**
 * Runs a verifier's `body` as one probe run, then erases what it adopted and ends the process.
 *
 * The body returns how many checks failed; it never ends the process itself, because a
 * `process.exit` inside it would skip the erasure. The exit status is 1 if a check failed, the body
 * threw, or the erasure failed.
 *
 * `VERIFY_KEEP_FAILED_PROBES=true` keeps a failed run's companies so they can be inspected. The run
 * still fails and prints their ids, and `npm run verify:probe-residue -- erase <id…>` erases them.
 */
export async function runProbe(
  name: string,
  body: (run: ProbeRun) => Promise<number>,
): Promise<never> {
  let eraser: DataSource;
  try {
    eraser = await openEraser(name);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }

  const companies = new Set<string>();
  const people = new Set<string>();
  const signups = new Set<string>();
  const run: ProbeRun = {
    name,
    adopt: (id) => (companies.add(id), id),
    adoptPerson: (id) => (people.add(id), id),
    adoptSignup: (id) => (signups.add(id), id),
    unusedTaxId: (country) => unusedTaxId(eraser, country),
    holderOf: async (taxId, country) => {
      const [holder]: Array<{ id: string; legalName: string }> =
        await eraser.query(
          `SELECT "id", "legal_name" AS "legalName" FROM "organizations" WHERE "tax_id" = $1 AND "country" = $2`,
          [taxId, country.toUpperCase()],
        );
      return holder ?? null;
    },
    arrange: async (sql, parameters) => {
      await eraser.query(sql, parameters);
    },
  };

  let failed = true;
  try {
    failed = (await body(run)) > 0;
  } catch (error) {
    console.error(error);
  }

  let erased = true;
  if (failed && process.env['VERIFY_KEEP_FAILED_PROBES'] === 'true') {
    console.error(
      `\n${name}: se conservan ${companies.size} empresa(s) para inspeccionarlas: ${[...companies].join(' ')}\n` +
        `  Bórralas con: npm run verify:probe-residue -- erase ${[...companies].join(' ')}`,
    );
  } else {
    try {
      const report = await eraseProbeRecords(eraser, name, {
        companies: [...companies],
        people: [...people],
        signups: [...signups],
      });
      console.log(
        `\n${name}: borrado lo que creó: ${report.companies} empresa(s), ${report.people} persona(s), ${report.signups} alta(s).`,
      );
    } catch (error) {
      erased = false;
      console.error(`\n${name}: no se pudo borrar lo que creó.`);
      console.error(error);
    }
  }
  await eraser.destroy();
  process.exit(failed || !erased ? 1 : 0);
}

/** The schema owner's connection, proven able to erase a company before the run creates one. */
export async function openEraser(name: string): Promise<DataSource> {
  const { host, port, username, password, database, ssl } =
    AppDataSource.options as {
      host?: string;
      port?: number;
      username?: string;
      password?: string;
      database?: string;
      ssl?: unknown;
    };
  const eraser = await new DataSource({
    type: 'postgres',
    host,
    port,
    username,
    password,
    database,
    ssl: ssl as never,
  }).initialize();
  const [{ bypasses, deletes }]: Array<{
    bypasses: boolean;
    deletes: boolean;
  }> = await eraser.query(
    `SELECT (r."rolsuper" OR r."rolbypassrls") AS bypasses, has_table_privilege('organizations', 'DELETE') AS deletes
       FROM pg_roles r WHERE r."rolname" = current_user`,
  );
  if (!bypasses || !deletes) {
    await eraser.destroy();
    throw new Error(
      `${name}: «${username}» no puede borrar las empresas que la sonda crearía, así que no se crea ninguna. ` +
        'Define DB_MIGRATION_USERNAME/DB_MIGRATION_PASSWORD con el dueño del esquema (como en data-source.ts).',
    );
  }
  return eraser;
}

const DRAWS = 8;

async function unusedTaxId(
  eraser: DataSource,
  country: string,
): Promise<string> {
  for (let attempt = 1; attempt <= DRAWS; attempt++) {
    const taxId = uniqueTestTaxId(country);
    const [{ held }]: Array<{ held: boolean }> = await eraser.query(
      `SELECT EXISTS (SELECT 1 FROM "organizations" WHERE "tax_id" = $1 AND "country" = $2) AS held`,
      [taxId, country.toUpperCase()],
    );
    if (!held) return taxId;
  }
  throw new Error(
    `${DRAWS} identificadores de ${country} sorteados y todos los tiene alguna empresa.`,
  );
}

export type ProbeRecords = TestRecords;

/**
 * Erases a run's companies, the probe people left without a company, the people it named and its
 * signups, in one transaction, and proves it: the erasure the integration suites use
 * (`eraseTestRecords`), with the run named as the motive of the retention exception.
 */
export function eraseProbeRecords(
  eraser: DataSource,
  name: string,
  records: Partial<ProbeRecords>,
): Promise<ErasedRecords> {
  return eraseTestRecords(eraser, `Verification probe ${name} (F-43)`, records);
}
