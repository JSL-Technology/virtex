/**
 * La prueba de diferencia de permisos de las migraciones de tenencia (docs/arquitectura/02 §8).
 *
 * ## Qué afirma
 *
 * Una migración de tenencia reorganiza QUIÉN contrata y DÓNDE viven los datos. No puede, de paso,
 * dejar a nadie hacer algo que antes no podía. Esto lo prueba sobre una base con empresas, grupos y
 * personas reales —no sobre una vacía, donde cualquier relleno es correcto porque no rellena nada—:
 *
 *  1. aplica todas las migraciones anteriores a la primera de tenencia y siembra un escenario con
 *     un grupo de cuatro empresas (una con control que termina en el futuro), una ex filial, dos
 *     empresas sueltas, pertenencias suspendidas, un rol de plataforma, sucursales y planes;
 *  2. toma una foto de la autorización TAL COMO LA VE LA APLICACIÓN, conectada como `virtex_app`
 *     y empresa por empresa bajo la RLS: pertenencias, roles y asignaciones, el conjunto efectivo
 *     (persona, empresa, permiso) con la misma regla que `UserIdentityService.permissionsFor`, los
 *     accesos a sucursal, el plan y sus funciones, y qué filas de cliente ve cada empresa;
 *  3. y del catálogo, como dueño: el texto de toda política, la RLS de cada tabla y los privilegios
 *     de `virtex_app` sobre `public`;
 *  4. aplica, una a una, las migraciones de tenencia y las que hay entre ellas, y exige la MISMA
 *     foto después de cada una;
 *  5. comprueba lo que el relleno tenía que hacer: un tenant por grupo, el nombre de la matriz, y
 *     como propietarios solo quienes administran TODAS las empresas del grupo; y, con M4, una
 *     suscripción por contrato —la del grupo facturado por la matriz es una—, cada empresa con
 *     sus derechos exactos, y ninguna referencia del proveedor compartida por dos clientes;
 *  6. prueba T6: ser propietario de la organización no añade un solo permiso en ninguna empresa;
 *  7. revierte, exige la foto de antes, reaplica y la exige otra vez.
 *
 * Los derechos de cada empresa son su plan, sus funciones, sus límites, el estado, el período, la
 * ventana de gracia y si está en servicio en un instante fijo (`inService`). Las referencias del
 * proveedor de pago se comparan aparte: M4 deja de guardar las que comparten empresas de dos
 * clientes distintos —ninguna de las dos es la dueña— y no las restituye al revertir.
 *
 * Una diferencia, por pequeña que sea, falla: una migración de tenencia que amplíe un solo
 * permiso no se aplica.
 *
 *   APP_DB_PASSWORD=... npm run verify:tenancy-migration
 */
import 'reflect-metadata';
import { Client } from 'pg';
import { DataSource, MigrationInterface } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';

import { AppDataSource } from '../../apps/backend/api/src/app/database/data-source';
import { inService } from '../../apps/backend/api/src/app/saas/plan-change';

/**
 * Las migraciones de tenencia, en orden. Se aplican también las que hay entre ellas (el catálogo de
 * productos, que M4 necesita), y todas quedan probadas igual. Las de M5–M6 se añaden aquí.
 */
const TENANCY_MIGRATIONS = ['ControlPlaneTenancy1789900000000', 'SubscriptionsInControlPlane1789920000000'];

/** El instante en que se decide si cada empresa está en servicio: el mismo en todas las fotos. */
const AT = new Date();
const days = (n: number) => new Date(AT.getTime() + n * 86_400_000);

const PROBE_DB = process.env['TENANCY_PROBE_DB'] ?? 'virtex_tenancy_probe';
const APP_PASSWORD = process.env['APP_DB_PASSWORD'];
const options = AppDataSource.options as { host?: string; port?: number; username?: string; password?: string };

let failures = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
}

/** Igualdad de dos listas, diciendo qué sobra y qué falta cuando no lo son. */
function same(name: string, expected: readonly string[], actual: readonly string[]): void {
  const want = new Set(expected);
  const have = new Set(actual);
  const missing = [...want].filter((x) => !have.has(x));
  const extra = [...have].filter((x) => !want.has(x));
  const show = (xs: string[]) => xs.slice(0, 8).join(' | ') + (xs.length > 8 ? ` … (${xs.length})` : '');
  check(
    name,
    !missing.length && !extra.length && expected.length === actual.length,
    [missing.length ? `faltan: ${show(missing)}` : '', extra.length ? `sobran: ${show(extra)}` : ''].filter(Boolean).join('\n      '),
  );
}

const admin = () => new Client({ host: options.host, port: options.port, user: options.username, password: options.password, database: 'postgres' });

// ── El escenario ────────────────────────────────────────────────────────────────────────────

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const C = { P: ID(1), S1: ID(2), S11: ID(3), F: ID(4), S2: ID(5), A: ID(6), B: ID(7), D1: ID(8), D2: ID(9) } as const;
const U = { U1: ID(101), U2: ID(102), U3: ID(103), U4: ID(104), U5: ID(105), U6: ID(106), U7: ID(107), U8: ID(108) } as const;
const NAMES: Record<keyof typeof C, string> = {
  P: 'QA Grupo Matriz',
  S1: 'QA Filial Uno',
  S11: 'QA Nieta',
  F: 'QA Filial con control hasta el futuro',
  S2: 'QA Ex filial',
  A: 'QA Suelta A',
  B: 'QA Suelta B',
  D1: 'QA Referencia compartida 1',
  D2: 'QA Referencia compartida 2',
};
const PLAN = ID(201);
const PLAN2 = ID(202);
const PLATFORM_ROLE = ID(301);

async function seed(ds: DataSource): Promise<void> {
  // Las empresas, en el orden en que se crearon: la matriz es la más antigua, pero el nombre del
  // grupo sale de que nadie la controla, no de su fecha.
  let minute = 0;
  for (const key of ['S1', 'P', 'S11', 'F', 'S2', 'A', 'B', 'D1', 'D2'] as const) {
    await ds.query(
      `INSERT INTO "organizations" ("id", "legal_name", "country", "timezone", "books_language", "created_at") VALUES ($1, $2, 'DO', 'America/Santo_Domingo', 'es', now() - make_interval(mins => $3))`,
      [C[key], NAMES[key], 100 - minute++],
    );
  }
  await ds.query(
    `INSERT INTO "organization_subsidiaries" ("parent_organization_id", "subsidiary_organization_id", "ownership", "control_ended_on") VALUES
       ($1, $2, 100, NULL), ($2, $3, 60, NULL), ($1, $4, 51, CURRENT_DATE + 30), ($1, $5, 100, CURRENT_DATE - 30)`,
    [C.P, C.S1, C.S11, C.F, C.S2],
  );

  await ds.query(`INSERT INTO "saas_plans" ("id", "slug", "name") VALUES ($1, 'qa-tenancy-plan', 'QA Plan de tenencia')`, [PLAN]);
  await ds.query(
    `INSERT INTO "saas_plan_features" ("featureKey", "isEnabled", "planId") VALUES ('collections', true, $1), ('consolidation', true, $1), ('ai', false, $1)`,
    [PLAN],
  );
  await ds.query(`INSERT INTO "saas_plan_limits" ("plan_id", "resource", "valueType", "limit", "period") VALUES ($1, 'customers', 'NUMERIC', 25, 'lifetime')`, [PLAN]);
  await ds.query(`INSERT INTO "saas_plans" ("id", "slug", "name") VALUES ($1, 'qa-tenancy-plan-2', 'QA Plan de tenencia 2')`, [PLAN2]);
  await ds.query(`INSERT INTO "saas_plan_features" ("featureKey", "isEnabled", "planId") VALUES ('ai', true, $1)`, [PLAN2]);

  // The subscription as it lived on each company before M4:
  // - the group billed through its parent: the parent's copy on the matrix, its subsidiary and its
  //   granddaughter; the company with control until the future has none;
  // - A, granted in development: no provider references;
  // - B in arrears, inside its dunning window; the ex-subsidiary cancelled, still inside its grace;
  // - D1 and D2, companies of two DIFFERENT customers carrying the same provider references — what
  //   the probes used to leave behind, and what no payment provider would ever send.
  const subscription = async (keys: Array<keyof typeof C>, fields: Record<string, unknown>) => {
    const names = Object.keys(fields);
    await ds.query(
      `UPDATE "organizations" SET ${names.map((name, i) => `"${name}" = $${i + 2}`).join(', ')} WHERE "id" = ANY($1::uuid[])`,
      [keys.map((key) => C[key]), ...names.map((name) => fields[name])],
    );
  };
  const group = { plan_id: PLAN, subscription_status: 'active', subscription_period_end: days(30), external_subscription_id: 'sub_qa_group', external_customer_id: 'cus_qa_group' };
  await subscription(['P', 'S1', 'S11'], group);
  await subscription(['A'], { plan_id: PLAN, subscription_status: 'active', subscription_period_start: days(-1), subscription_period_end: days(365) });
  await subscription(['B'], {
    plan_id: PLAN2,
    subscription_status: 'past_due',
    subscription_period_end: days(30),
    grace_period_end: days(5),
    external_subscription_id: 'sub_qa_b',
    external_customer_id: 'cus_qa_b',
  });
  await subscription(['S2'], { subscription_status: 'canceled', grace_period_end: days(10), external_subscription_id: 'sub_qa_s2', external_customer_id: 'cus_qa_s2' });
  await subscription(['D1'], { plan_id: PLAN, subscription_status: 'active', subscription_period_end: days(30), external_subscription_id: 'sub_qa_dup', external_customer_id: 'cus_qa_dup' });
  await subscription(['D2'], { plan_id: PLAN, subscription_status: 'trialing', subscription_period_end: days(14), external_subscription_id: 'sub_qa_dup', external_customer_id: 'cus_qa_dup' });

  for (const [key, id] of Object.entries(U)) {
    await ds.query(`INSERT INTO "users" ("id", "email", "firstName", "lastName", "status") VALUES ($1, $2, 'QA', $3, 'ACTIVE')`, [
      id,
      `qa-tenancy-${key.toLowerCase()}@virtex.test`,
      `Tenencia ${key}`,
    ]);
  }

  const roles: Record<string, string> = {};
  let n = 400;
  for (const [key, company] of Object.entries(C)) {
    roles[`${key}:ADMINISTRATOR`] = ID(n++);
    roles[`${key}:ACCOUNTANT`] = ID(n++);
    await ds.query(
      `INSERT INTO "roles" ("id", "name", "permissions", "organization_id", "is_system_role") VALUES
         ($1, 'ADMINISTRATOR', '*', $3, true), ($2, 'ACCOUNTANT', 'journal-entries:view,reports:view_financial', $3, true)`,
      [roles[`${key}:ADMINISTRATOR`], roles[`${key}:ACCOUNTANT`], company],
    );
  }
  // A platform role applies in every company the person enters (permissionsFor).
  await ds.query(`INSERT INTO "roles" ("id", "name", "permissions", "organization_id", "is_system_role") VALUES ($1, 'QA_SUPPORT', 'support:view', NULL, true)`, [
    PLATFORM_ROLE,
  ]);

  /** [persona, empresa, rol en ella o null, pertenencia suspendida] */
  const grants: Array<[string, keyof typeof C, 'ADMINISTRATOR' | 'ACCOUNTANT' | null, boolean]> = [
    // U1 administra todo el grupo de P —P, S1, S11 y F— y nada más: propietaria del grupo.
    [U.U1, 'P', 'ADMINISTRATOR', false],
    [U.U1, 'S1', 'ADMINISTRATOR', false],
    [U.U1, 'S11', 'ADMINISTRATOR', false],
    [U.U1, 'F', 'ADMINISTRATOR', false],
    // U2 administra la matriz y solo lleva la contabilidad de S1: no es propietaria.
    [U.U2, 'P', 'ADMINISTRATOR', false],
    [U.U2, 'S1', 'ACCOUNTANT', false],
    // U3 administra A con la pertenencia suspendida; U4 la administra de verdad.
    [U.U3, 'A', 'ADMINISTRATOR', true],
    [U.U4, 'A', 'ADMINISTRATOR', false],
    // U5 es contadora de B con un rol de plataforma; U6 administraba B y está suspendida.
    [U.U5, 'B', 'ACCOUNTANT', false],
    [U.U6, 'B', 'ADMINISTRATOR', true],
    // U7 administra la ex filial, que ya no es del grupo.
    [U.U7, 'S2', 'ADMINISTRATOR', false],
    // U8 solo es contadora de la matriz: la prueba T6 la hará propietaria del grupo.
    [U.U8, 'P', 'ACCOUNTANT', false],
  ];
  for (const [user, key, role, suspended] of grants) {
    await ds.query(
      `INSERT INTO "user_organizations" ("user_id", "organization_id", "suspended_at") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [user, C[key], suspended ? new Date('2026-01-15T00:00:00Z') : null],
    );
    if (role) await ds.query(`INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`, [user, roles[`${key}:${role}`]]);
  }
  await ds.query(`INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`, [U.U5, PLATFORM_ROLE]);

  // A branch and a customer per company; branch access for two people.
  let b = 600;
  const branches: Record<string, string> = {};
  for (const [key, company] of Object.entries(C)) {
    branches[key] = ID(b++);
    await ds.query(`INSERT INTO "branches" ("id", "organization_id", "code", "name") VALUES ($1, $2, 'QA-01', 'Sede')`, [branches[key], company]);
    await ds.query(`INSERT INTO "customers" ("organization_id", "companyName") VALUES ($1, $2)`, [company, `QA Cliente de ${NAMES[key as keyof typeof C]}`]);
  }
  await ds.query(
    `INSERT INTO "user_branch_access" ("user_id", "branch_id", "organization_id") VALUES ($1, $2, $3), ($4, $5, $6)`,
    [U.U2, branches['P'], C.P, U.U5, branches['B'], C.B],
  );
}

// ── La foto ─────────────────────────────────────────────────────────────────────────────────

interface Snapshot {
  memberships: string[];
  assignments: string[];
  roles: string[];
  effective: string[];
  branchAccess: string[];
  products: string[];
  references: string[];
  visibility: string[];
  policies: string[];
  rowSecurity: string[];
  grants: string[];
}

const rowsOf = async (client: Client, sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows;

/** As the application sees it, connected as `virtex_app`, and the catalogue as its owner. */
async function snapshot(app: Client, owner: Client): Promise<Snapshot> {
  const memberships = await rowsOf(app, `SELECT "user_id", "organization_id", "suspended_at" IS NOT NULL AS "suspended", "default_branch_id" FROM "user_organizations"`);
  const assignments = await rowsOf(app, `SELECT "user_id", "role_id" FROM "user_roles"`);
  const roles = await rowsOf(app, `SELECT "id", "organization_id", "name", "permissions", "is_system_role" FROM "roles"`);

  // UserIdentityService.permissionsFor: roles of the company and platform roles, for a membership
  // that stands.
  const roleById = new Map(roles.map((r) => [r.id as string, r]));
  const effective = new Set<string>();
  for (const m of memberships.filter((row) => !row.suspended)) {
    for (const a of assignments.filter((row) => row.user_id === m.user_id)) {
      const role = roleById.get(a.role_id);
      if (!role || (role.organization_id !== null && role.organization_id !== m.organization_id)) continue;
      for (const permission of String(role.permissions).split(',').filter(Boolean)) {
        effective.add(`${m.user_id}|${m.organization_id}|${permission}`);
      }
    }
  }

  // Branch access and visible customers, company by company, under its own row-level context.
  const companies = await rowsOf(
    app,
    `SELECT "id", "plan_id", "subscription_status", "subscription_period_start", "subscription_period_end", "grace_period_end",
            "external_subscription_id", "external_customer_id"
       FROM "organizations" ORDER BY "id"`,
  );
  const branchAccess: string[] = [];
  const visibility: string[] = [];
  for (const { id } of companies) {
    await app.query('BEGIN');
    await app.query(`SELECT set_config('app.current_organization', $1, true)`, [id]);
    for (const r of await rowsOf(app, `SELECT "user_id", "branch_id", "organization_id" FROM "user_branch_access"`)) {
      branchAccess.push(`${id}|${r.user_id}|${r.branch_id}|${r.organization_id}`);
    }
    for (const r of await rowsOf(app, `SELECT "organization_id", count(*)::int AS "n" FROM "customers" GROUP BY 1`)) {
      visibility.push(`${id} ve ${r.organization_id}: ${r.n}`);
    }
    await app.query('COMMIT');
  }

  const features = await rowsOf(app, `SELECT "planId", "featureKey", "isEnabled" FROM "saas_plan_features"`);
  const limits = await rowsOf(app, `SELECT "plan_id", "resource", "limit", "period", "is_unlimited" FROM "saas_plan_limits"`);
  const when = (value: unknown) => (value ? new Date(value as string).toISOString() : '-');
  const products = companies.flatMap((c) => [
    `${c.id}|plan:${c.plan_id}|${c.subscription_status}|start:${when(c.subscription_period_start)}|end:${when(c.subscription_period_end)}` +
      `|grace:${when(c.grace_period_end)}|in service:${inService({ subscriptionStatus: c.subscription_status, gracePeriodEnd: c.grace_period_end }, AT)}`,
    ...features.filter((f) => f.planId === c.plan_id && f.isEnabled).map((f) => `${c.id}|feature:${f.featureKey}`),
    ...limits.filter((l) => l.plan_id === c.plan_id).map((l) => `${c.id}|limit:${l.resource}:${l.limit}:${l.period}:${l.is_unlimited}`),
  ]);
  const references = companies.map((c) => `${c.id}|${c.external_subscription_id}|${c.external_customer_id}`);

  const policies = await rowsOf(
    owner,
    `SELECT schemaname, tablename, policyname, permissive, roles::text, cmd, qual, with_check FROM pg_policies`,
  );
  const rowSecurity = await rowsOf(
    owner,
    `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE c.relkind IN ('r', 'p')`,
  );
  const grants = await rowsOf(
    owner,
    `SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = 'virtex_app' AND table_schema = 'public'`,
  );

  const line = (row: Record<string, unknown>) => JSON.stringify(row);
  return {
    memberships: memberships.map(line),
    assignments: assignments.map(line),
    roles: roles.map(line),
    effective: [...effective],
    branchAccess,
    products,
    references,
    visibility,
    policies: policies.map(line),
    rowSecurity: rowSecurity.map(line),
    grants: grants.map(line),
  };
}

/** The provider references once M4 has run: the same, but none shared by two customers. */
function detached(references: readonly string[]): string[] {
  return references.map((line) => (line.startsWith(C.D1) || line.startsWith(C.D2) ? `${line.split('|')[0]}|null|null` : line));
}

function compare(label: string, before: Snapshot, after: Snapshot, references: readonly string[] = before.references): void {
  same(`${label}: las referencias del proveedor de cada empresa, las esperadas`, references, after.references);
  const parts: Array<[keyof Snapshot, string]> = [
    ['memberships', 'las pertenencias'],
    ['assignments', 'las asignaciones de rol'],
    ['roles', 'los roles y sus permisos'],
    ['effective', 'el conjunto efectivo (persona, empresa, permiso)'],
    ['branchAccess', 'los accesos a sucursal, vistos desde cada empresa'],
    ['products', 'el plan, las funciones, los límites, el estado, el período, la gracia y si está en servicio, de cada empresa'],
    ['visibility', 'qué filas de cliente ve cada empresa'],
    ['policies', 'el texto de toda política'],
    ['rowSecurity', 'la RLS y el FORCE de cada tabla de public'],
    ['grants', 'los privilegios de virtex_app sobre public'],
  ];
  for (const [key, what] of parts) same(`${label}: ${what}, idénticos`, before[key], after[key]);
}

// ── Lo que el relleno tenía que hacer ───────────────────────────────────────────────────────

async function checkBackfill(owner: Client, label: string): Promise<void> {
  const tenantOf = new Map(
    (await rowsOf(owner, `SELECT "id", "tenant_id" FROM "organizations" WHERE "id" = ANY($1::uuid[])`, [Object.values(C)])).map((r) => [
      r.id as string,
      r.tenant_id as string,
    ]),
  );
  check(`${label}: toda empresa está en un tenant`, (await rowsOf(owner, `SELECT 1 FROM "organizations" WHERE "tenant_id" IS NULL`)).length === 0);
  const group = [C.P, C.S1, C.S11, C.F].map((id) => tenantOf.get(id));
  check(`${label}: el grupo (matriz, filial, nieta y filial con control futuro) comparte un tenant`, new Set(group).size === 1 && !!group[0]);
  const apart = [group[0], tenantOf.get(C.S2), tenantOf.get(C.A), tenantOf.get(C.B), tenantOf.get(C.D1), tenantOf.get(C.D2)];
  check(`${label}: la ex filial y cada empresa suelta tienen el suyo`, new Set(apart).size === 6);

  const customers = await rowsOf(
    owner,
    `SELECT o."id", s."name", s."id" AS "customer"
       FROM "organizations" o
       JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
       JOIN "control_plane"."subscriber_organizations" s ON s."id" = t."subscriber_organization_id"
      WHERE o."id" = ANY($1::uuid[])`,
    [Object.values(C)],
  );
  const customerOf = new Map(customers.map((r) => [r.id as string, r]));
  check(`${label}: el grupo se llama como su matriz, la que nadie controla`, customerOf.get(C.P)?.name === NAMES.P, `se llama «${customerOf.get(C.P)?.name}»`);

  const ownersOf = async (company: string) =>
    (
      await rowsOf(
        owner,
        `SELECT m."user_id" FROM "control_plane"."organization_members" m WHERE m."subscriber_organization_id" = $1 AND m."role" = 'OWNER' ORDER BY 1`,
        [customerOf.get(company)?.customer],
      )
    ).map((r) => r.user_id as string);
  same(`${label}: propietaria del grupo, solo quien administra sus cuatro empresas`, [U.U1], await ownersOf(C.P));
  same(`${label}: propietaria de la ex filial, quien la administra`, [U.U7], await ownersOf(C.S2));
  same(`${label}: propietaria de A, quien la administra con la pertenencia vigente`, [U.U4], await ownersOf(C.A));
  same(`${label}: B no tiene propietaria: su administradora está suspendida`, [], await ownersOf(C.B));
}

// ── Lo que M4 tenía que hacer ───────────────────────────────────────────────────────────────

async function checkSubscriptions(owner: Client, app: Client, label: string): Promise<void> {
  const rows = await rowsOf(
    owner,
    `SELECT e."legal_entity_id" AS "company", s."id", s."subscriber_organization_id" AS "customer", s."status",
            s."external_subscription_id" AS "reference", t."subscriber_organization_id" AS "companyCustomer"
       FROM "control_plane"."product_enablements" e
       JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
       JOIN "organizations" o ON o."id" = e."legal_entity_id"
       JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
      WHERE e."product_code" = 'erp' AND e."legal_entity_id" = ANY($1::uuid[])`,
    [Object.values(C)],
  );
  const of = new Map(rows.map((row) => [row.company as string, row]));
  const groupIds = [C.P, C.S1, C.S11].map((id) => of.get(id)?.id);
  check(`${label}: el grupo facturado por la matriz es UNA suscripción, no tres copias`, new Set(groupIds).size === 1 && !!groupIds[0]);
  check(`${label}: la del grupo conserva la referencia del proveedor`, of.get(C.P)?.reference === 'sub_qa_group');
  check(`${label}: la empresa del grupo sin suscripción sigue sin ella`, !of.has(C.F));
  check(
    `${label}: A, B y la ex filial tienen cada una la suya`,
    new Set([of.get(C.A)?.id, of.get(C.B)?.id, of.get(C.S2)?.id, groupIds[0]]).size === 4,
  );
  check(
    `${label}: cada suscripción es de la organización de sus empresas`,
    rows.length > 0 && rows.every((row) => row.customer === row.companyCustomer),
  );
  check(
    `${label}: la referencia que compartían dos clientes no se guarda en ninguno, y cada uno conserva su estado`,
    of.get(C.D1)?.reference === null && of.get(C.D2)?.reference === null && of.get(C.D1)?.id !== of.get(C.D2)?.id &&
      of.get(C.D1)?.status === 'active' && of.get(C.D2)?.status === 'trialing',
  );
  const drift = await rowsOf(
    owner,
    `SELECT o."id" FROM "organizations" o
       JOIN "control_plane"."product_enablements" e ON e."legal_entity_id" = o."id" AND e."product_code" = 'erp'
       JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
      WHERE ROW(o."plan_id", o."subscription_status", o."subscription_period_start", o."subscription_period_end", o."grace_period_end",
                o."external_customer_id", o."external_subscription_id")
            IS DISTINCT FROM ROW(s."plan_id", s."status", s."period_start", s."period_end", s."grace_period_end",
                s."external_customer_id", s."external_subscription_id")`,
  );
  check(`${label}: las columnas de cada empresa son las del plano de control`, drift.length === 0, `${drift.length} distintas`);

  // As the application: a write to the company's copy is refused, and one to the subscription is
  // what changes it.
  let refused = false;
  try {
    await app.query(`UPDATE "organizations" SET "subscription_status" = 'canceled' WHERE "id" = $1`, [C.A]);
  } catch (error) {
    refused = /recorded in the control plane/.test((error as Error).message);
  }
  check(`${label}: como virtex_app, la suscripción no se escribe en la empresa`, refused);
}

// ── El ensayo ───────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  if (!APP_PASSWORD) {
    console.error('✗ APP_DB_PASSWORD no está definida: la prueba se hace como virtex_app, que es como vive la aplicación.');
    process.exit(1);
  }

  const a = admin();
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS "${PROBE_DB}" WITH (FORCE)`);
  await a.query(`CREATE DATABASE "${PROBE_DB}"`);
  await a.end();

  const ds = new DataSource({ ...(AppDataSource.options as PostgresConnectionOptions), database: PROBE_DB, logging: false });
  await ds.initialize();
  const stampOf = (m: MigrationInterface): number => Number(/(\d{13,})$/.exec(m.name ?? m.constructor.name)?.[1]);
  const nameOf = (m: MigrationInterface) => m.name ?? m.constructor.name;
  const ordered = [...ds.migrations].sort((x, y) => stampOf(x) - stampOf(y));
  const tenancy = TENANCY_MIGRATIONS.map((name) => {
    const found = ordered.find((m) => nameOf(m) === name);
    if (!found) throw new Error(`la migración de tenencia ${name} no existe`);
    return found;
  });
  const firstTenancy = stampOf(tenancy[0]);
  const lastTenancy = stampOf(tenancy[tenancy.length - 1]);
  // The tenancy migrations and whatever runs between them, each one compared.
  const window = ordered.filter((m) => stampOf(m) >= firstTenancy && stampOf(m) <= lastTenancy);
  const m4 = tenancy.find((m) => nameOf(m) === 'SubscriptionsInControlPlane1789920000000') as MigrationInterface;

  await ds.query(`CREATE TABLE IF NOT EXISTS "migrations" ("id" SERIAL PRIMARY KEY, "timestamp" bigint NOT NULL, "name" character varying NOT NULL)`);
  await ds.query(
    `CREATE TABLE IF NOT EXISTS "typeorm_metadata" ("type" character varying NOT NULL, "database" character varying, "schema" character varying, "table" character varying, "name" character varying, "value" text)`,
  );

  const run = async (migration: MigrationInterface, direction: 'up' | 'down') => {
    const runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await migration[direction](runner);
      await runner.commitTransaction();
    } catch (error) {
      await runner.rollbackTransaction();
      throw new Error(`${nameOf(migration)} (${direction}): ${(error as Error).message}`);
    } finally {
      await runner.release();
    }
  };

  const owner = new Client({ host: options.host, port: options.port, user: options.username, password: options.password, database: PROBE_DB });
  const app = new Client({ host: options.host, port: options.port, user: 'virtex_app', password: APP_PASSWORD, database: PROBE_DB });

  try {
    const before = ordered.filter((m) => stampOf(m) < firstTenancy);
    for (const migration of before) await run(migration, 'up');
    console.log(`  · ${before.length} migraciones anteriores aplicadas; escenario sembrado`);
    await seed(ds);

    await owner.connect();
    await app.connect();
    const baseline = await snapshot(app, owner);
    // The scenario's authorization, written out: the rule the snapshot mirrors is checked too —
    // suspended memberships grant nothing, a platform role applies where its holder enters, and a
    // role of one company does not reach another.
    same(
      'el escenario: los 14 permisos efectivos que define, ni uno más',
      [
        `${U.U1}|${C.P}|*`, `${U.U1}|${C.S1}|*`, `${U.U1}|${C.S11}|*`, `${U.U1}|${C.F}|*`,
        `${U.U2}|${C.P}|*`, `${U.U2}|${C.S1}|journal-entries:view`, `${U.U2}|${C.S1}|reports:view_financial`,
        `${U.U4}|${C.A}|*`,
        `${U.U5}|${C.B}|journal-entries:view`, `${U.U5}|${C.B}|reports:view_financial`, `${U.U5}|${C.B}|support:view`,
        `${U.U7}|${C.S2}|*`,
        `${U.U8}|${C.P}|journal-entries:view`, `${U.U8}|${C.P}|reports:view_financial`,
      ],
      baseline.effective,
    );
    same(
      'el escenario: cada empresa ve solo sus clientes, como virtex_app',
      Object.values(C).map((id) => `${id} ve ${id}: 1`),
      baseline.visibility,
    );

    const afterM4 = detached(baseline.references);
    let m4Ran = false;
    for (const migration of window) {
      await run(migration, 'up');
      m4Ran ||= migration === m4;
      compare(`tras ${nameOf(migration)}`, baseline, await snapshot(app, owner), m4Ran ? afterM4 : baseline.references);
    }
    await checkBackfill(owner, 'relleno');
    await checkSubscriptions(owner, app, 'M4');

    // T6: ownership of the organization is the contract, not access. U8 becomes an owner of the
    // group and holds exactly what she held, in every company.
    const [{ customer }] = await rowsOf(
      owner,
      `SELECT t."subscriber_organization_id" AS "customer" FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id" WHERE o."id" = $1`,
      [C.P],
    );
    await app.query(`INSERT INTO "control_plane"."organization_members" ("subscriber_organization_id", "user_id", "role") VALUES ($1, $2, 'OWNER')`, [customer, U.U8]);
    same('T6: ser propietaria de la organización no añade ningún permiso en ninguna empresa', baseline.effective, (await snapshot(app, owner)).effective);

    for (const migration of [...window].reverse()) await run(migration, 'down');
    // Reverting keeps every company's rights; a reference M4 stopped keeping is not restored.
    compare('revertidas', baseline, await snapshot(app, owner), afterM4);
    check(
      'revertidas: no queda el esquema control_plane, ni organizations.tenant_id, ni saas_plans.product_code',
      (await rowsOf(owner, `SELECT 1 FROM pg_namespace WHERE nspname = 'control_plane'`)).length === 0 &&
        (await rowsOf(owner, `SELECT 1 FROM information_schema.columns WHERE table_name = 'organizations' AND column_name = 'tenant_id'`)).length === 0 &&
        (await rowsOf(owner, `SELECT 1 FROM information_schema.columns WHERE table_name = 'saas_plans' AND column_name = 'product_code'`)).length === 0,
    );

    for (const migration of window) await run(migration, 'up');
    compare('reaplicadas', baseline, await snapshot(app, owner), afterM4);
    await checkBackfill(owner, 'reaplicadas');
    await checkSubscriptions(owner, app, 'M4 reaplicada');
  } finally {
    await app.end().catch(() => undefined);
    await owner.end().catch(() => undefined);
    await ds.destroy();
    if (process.env['TENANCY_PROBE_KEEP'] !== 'true') {
      const b = admin();
      await b.connect();
      await b.query(`DROP DATABASE IF EXISTS "${PROBE_DB}" WITH (FORCE)`);
      await b.end();
    } else {
      console.log(`  · base "${PROBE_DB}" conservada para inspección`);
    }
  }

  console.log(
    failures === 0
      ? '\n✓ Las migraciones de tenencia no amplían ni quitan un solo permiso ni un solo derecho, y su relleno es el esperado.\n'
      : `\n✗ ${failures} comprobaciones fallaron.\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
