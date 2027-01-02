import 'reflect-metadata';
import { readFileSync, writeFileSync } from 'node:fs';
import type { DataSource } from 'typeorm';
import {
  eraseProbeRecords,
  openEraser,
  type ProbeRecords,
} from './support/probe-run';

/**
 * What the verification probes left behind, and its erasure (F-43).
 *
 *   npm run verify:probe-residue -- record <file>   the companies, people, signups and tenants there are now
 *   npm run verify:probe-residue -- check <file>    fails if any is new since <file>, and names it
 *   npm run verify:probe-residue -- erase <id…>     erases those companies, probe people and signups
 *
 * CI records before the first probe and checks after the last one: a probe that creates something
 * and does not adopt it (`ProbeRun.adopt`) fails the build there, with what it left and the command
 * that erases it, instead of surfacing weeks later as a duplicate identifier in some other run.
 *
 * It reads and erases as the schema's owner (`DB_MIGRATION_USERNAME`), who sees every company's
 * rows: the same connection the probes erase with, refused before it reads anything if it could not.
 */

interface Census {
  organizations: string[];
  users: string[];
  pendingRegistrations: string[];
  tenants: string[];
}

const NAME = 'verify:probe-residue';

async function census(owner: DataSource): Promise<Census> {
  const ids = async (sql: string): Promise<string[]> =>
    ((await owner.query(sql)) as Array<{ id: string }>)
      .map((row) => row.id)
      .sort();
  return {
    organizations: await ids(`SELECT "id" FROM "organizations"`),
    users: await ids(`SELECT "id" FROM "users"`),
    pendingRegistrations: await ids(`SELECT "id" FROM "pending_registrations"`),
    tenants: await ids(`SELECT "id" FROM "control_plane"."tenants"`),
  };
}

function readCensus(file: string): Census {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<Census>;
  const keys: Array<keyof Census> = [
    'organizations',
    'users',
    'pendingRegistrations',
    'tenants',
  ];
  for (const key of keys) {
    if (!Array.isArray(parsed[key]))
      throw new Error(`${file} no es un censo de ${NAME}: le falta «${key}».`);
  }
  return parsed as Census;
}

async function check(owner: DataSource, file: string): Promise<number> {
  const before = readCensus(file);
  const now = await census(owner);
  const added = (key: keyof Census) => {
    const known = new Set(before[key]);
    return now[key].filter((id) => !known.has(id));
  };
  const organizations = added('organizations');
  const users = added('users');
  const signups = added('pendingRegistrations');
  const tenants = added('tenants');

  if (
    organizations.length + users.length + signups.length + tenants.length ===
    0
  ) {
    console.log(
      `${NAME}: ninguna sonda dejó nada: ${now.organizations.length} empresa(s), ${now.users.length} persona(s), como antes.`,
    );
    return 0;
  }

  console.error(`${NAME}: las sondas dejaron lo que crearon.\n`);
  if (organizations.length) {
    const rows: Array<{ id: string; legalName: string; createdAt: Date }> =
      await owner.query(
        `SELECT "id", "legal_name" AS "legalName", "created_at" AS "createdAt" FROM "organizations" WHERE "id" = ANY($1::uuid[]) ORDER BY "created_at"`,
        [organizations],
      );
    console.error(`  ${rows.length} empresa(s):`);
    for (const row of rows)
      console.error(
        `    ${row.id}  ${row.legalName}  (${new Date(row.createdAt).toISOString()})`,
      );
  }
  if (users.length) {
    const rows: Array<{ id: string; email: string }> = await owner.query(
      `SELECT "id", "email" FROM "users" WHERE "id" = ANY($1::uuid[]) ORDER BY "email"`,
      [users],
    );
    console.error(`  ${rows.length} persona(s):`);
    for (const row of rows) console.error(`    ${row.id}  ${row.email}`);
  }
  if (signups.length) {
    const rows: Array<{ id: string; email: string; status: string }> =
      await owner.query(
        `SELECT "id", "email", "status" FROM "pending_registrations" WHERE "id" = ANY($1::uuid[]) ORDER BY "email"`,
        [signups],
      );
    console.error(`  ${rows.length} alta(s):`);
    for (const row of rows)
      console.error(`    ${row.id}  ${row.email}  (${row.status})`);
  }
  if (tenants.length) {
    // A tenant is released with its last company (`trg_organizations_release_tenant`): one that
    // outlives them is not the probes' to erase, and says the release did not run.
    console.error(
      `  ${tenants.length} inquilino(s) del plano de control: ${tenants.join(' ')}`,
    );
  }
  console.error(
    '\n  Cada sonda adopta lo que crea (`ProbeRun.adopt`, `adoptPerson`, `adoptSignup`, tools/verify/support/probe-run.ts).' +
      `\n  Bórralo con: npm run verify:probe-residue -- erase ${[...organizations, ...users, ...signups].join(' ')}`,
  );
  return 1;
}

async function erase(owner: DataSource, ids: string[]): Promise<number> {
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const malformed = ids.filter((id) => !uuid.test(id));
  if (ids.length === 0 || malformed.length) {
    console.error(
      `${NAME} erase: se esperan ids de empresas, personas o altas${malformed.length ? `; no lo son: ${malformed.join(' ')}` : ''}.`,
    );
    return 1;
  }
  const which = async (table: string): Promise<string[]> =>
    (
      (await owner.query(
        `SELECT "id" FROM "${table}" WHERE "id" = ANY($1::uuid[])`,
        [ids],
      )) as Array<{ id: string }>
    ).map((row) => row.id);
  const records: ProbeRecords = {
    companies: await which('organizations'),
    people: await which('users'),
    signups: await which('pending_registrations'),
  };
  const known = new Set([
    ...records.companies,
    ...records.people,
    ...records.signups,
  ]);
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) {
    console.error(
      `${NAME} erase: no hay empresa, persona ni alta con el id ${unknown.join(' ')}; no se borra nada.`,
    );
    return 1;
  }
  const report = await eraseProbeRecords(owner, NAME, records);
  console.log(
    `${NAME}: borrado ${report.companies} empresa(s), ${report.people} persona(s), ${report.signups} alta(s).`,
  );
  return 0;
}

async function main(): Promise<number> {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode !== 'record' && mode !== 'check' && mode !== 'erase') {
    console.error(
      `Uso: npm run ${NAME} -- record <archivo> | check <archivo> | erase <id…>`,
    );
    return 2;
  }
  if (mode !== 'erase' && rest.length !== 1) {
    console.error(`${NAME} ${mode}: se espera un archivo.`);
    return 2;
  }
  const owner = await openEraser(NAME);
  try {
    if (mode === 'record') {
      const now = await census(owner);
      writeFileSync(rest[0], JSON.stringify(now));
      console.log(
        `${NAME}: censo en ${rest[0]}: ${now.organizations.length} empresa(s), ${now.users.length} persona(s), ` +
          `${now.pendingRegistrations.length} alta(s), ${now.tenants.length} inquilino(s).`,
      );
      return 0;
    }
    return mode === 'check'
      ? await check(owner, rest[0])
      : await erase(owner, rest);
  } finally {
    await owner.destroy();
  }
}

main().then(
  (status) => process.exit(status),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
