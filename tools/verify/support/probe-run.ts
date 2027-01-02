import { DataSource } from 'typeorm';
import { AppDataSource } from '../../../apps/backend/api/src/app/database/data-source';
import { uniqueTestTaxId } from '../../../apps/backend/api/src/app/common/database/testing/test-tax-identifier';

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

/** The mailbox of every probe account: `.test` is reserved by RFC 6761, so no customer can have it. */
export const PROBE_MAILBOX = '%@example.test';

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

export interface ProbeRecords {
  companies: string[];
  people: string[];
  signups: string[];
}

/**
 * Erases companies, the probe people left without a company, and signups, in one transaction, and
 * proves it. Anything that cannot go (a probe person who still belongs to a company the run did not
 * create, a company that survives) rolls the whole erasure back and throws.
 */
export async function eraseProbeRecords(
  eraser: DataSource,
  name: string,
  records: ProbeRecords,
): Promise<{ companies: number; people: number; signups: number }> {
  const { companies, signups } = records;
  return eraser.transaction(async (tx) => {
    await tx.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
    await tx.query(
      `SELECT set_config('virtex.fiscal_retention_reason', $1, true)`,
      [`Verification probe ${name} (F-43)`],
    );

    // The probe people of these companies, read before their memberships go with them.
    const members: Array<{ id: string }> = await tx.query(
      `SELECT u."id" FROM "users" u
        WHERE u."email" LIKE $2
          AND (u."organization_id" = ANY($1::uuid[])
               OR EXISTS (SELECT 1 FROM "user_organizations" m WHERE m."user_id" = u."id" AND m."organization_id" = ANY($1::uuid[])))`,
      [companies, PROBE_MAILBOX],
    );
    const people = [
      ...new Set([...records.people, ...members.map((member) => member.id)]),
    ];
    const notProbes: Array<{ email: string }> = await tx.query(
      `SELECT "email" FROM "users" WHERE "id" = ANY($1::uuid[]) AND "email" NOT LIKE $2`,
      [records.people, PROBE_MAILBOX],
    );
    if (notProbes.length > 0) {
      throw new Error(
        `${name}: solo se borran cuentas de sonda (${PROBE_MAILBOX}); adoptó ${notProbes.map((p) => p.email).join(', ')}.`,
      );
    }

    // Each DELETE counted by the database itself: a `WITH … RETURNING` read as a plain SELECT, since
    // TypeORM answers a bare DELETE on PostgreSQL with `[rows, affected]`, not with the rows.
    const erase = async (sql: string, ids: string[]): Promise<number> => {
      if (ids.length === 0) return 0;
      const [{ n }]: Array<{ n: number }> = await tx.query(
        `WITH gone AS (${sql} RETURNING 1) SELECT count(*)::int AS n FROM gone`,
        [ids],
      );
      return n;
    };
    const erasedCompanies = await erase(
      `DELETE FROM "organizations" WHERE "id" = ANY($1::uuid[])`,
      companies,
    );
    const erasedPeople = await erase(
      `DELETE FROM "users" u
        WHERE u."id" = ANY($1::uuid[]) AND u."organization_id" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "user_organizations" m WHERE m."user_id" = u."id")`,
      people,
    );
    const erasedSignups = await erase(
      `DELETE FROM "pending_registrations" WHERE "id" = ANY($1::uuid[])`,
      signups,
    );

    const [left]: Array<{
      companies: number;
      people: number;
      signups: number;
    }> = await tx.query(
      `SELECT (SELECT count(*) FROM "organizations" WHERE "id" = ANY($1::uuid[]))::int AS companies,
              (SELECT count(*) FROM "users" WHERE "id" = ANY($2::uuid[]))::int AS people,
              (SELECT count(*) FROM "pending_registrations" WHERE "id" = ANY($3::uuid[]))::int AS signups`,
      [companies, people, signups],
    );
    if (left.companies + left.people + left.signups > 0) {
      throw new Error(
        `${name}: después de borrar siguen ${left.companies} empresa(s), ${left.people} persona(s) y ${left.signups} alta(s) ` +
          'que la ejecución creó (una persona que pertenece a una empresa que no es de la ejecución no se borra).',
      );
    }
    return {
      companies: erasedCompanies,
      people: erasedPeople,
      signups: erasedSignups,
    };
  });
}
