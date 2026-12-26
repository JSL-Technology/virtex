import { Client } from 'pg';

import {
  APPLICATION_SCHEMAS,
  BASE_TABLES_SQL,
  BaseTableRow,
  CLASSIFIED_TABLE_NAMES,
  CROSS_TENANT_TABLES,
  GLOBAL_TABLES,
  INHERITED_TENANT_TABLES,
  MATERIALIZED_VIEWS,
  SCOPED_TABLES,
  classifiedName,
  coverageGaps,
} from '../../apps/backend/api/src/app/shared/tenancy/tenant-table-classification';

/**
 * Proves, against a live database, that the row-level policies isolate tenants.
 *
 * ## Why this is a script and not a unit test
 *
 * There is nothing to mock. The control being verified IS PostgreSQL's behaviour, so a test that
 * stubs the database would assert that the stub works. This connects twice — once as the owner to
 * arrange the data, once as `virtex_app` to read it back — and checks what the second connection can
 * actually see.
 *
 * Run it after `npm run migration:run` against a disposable database:
 *
 *   DB_HOST=... DB_NAME=... npm run verify:rls
 */

const OWNER = {
  host: process.env['DB_HOST'] ?? 'localhost',
  port: Number(process.env['DB_PORT'] ?? 5432),
  user: process.env['DB_USERNAME'] ?? 'postgres',
  password: process.env['DB_PASSWORD'] || undefined,
  database: process.env['DB_NAME'] ?? 'erp',
};

const APP = { ...OWNER, user: 'virtex_app', password: process.env['APP_DB_PASSWORD'] || undefined };

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
/** Two people, for the tables whose rows are a person's (AUDIT-008); `verify:rls-runtime` uses them. */
const PERSON_A = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const PERSON_B = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const ROLE_OF_B = 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2';
const ROLE_OF_A = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';

let failures = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n      esperado ${JSON.stringify(expected)}, obtenido ${JSON.stringify(actual)}`}`);
}

async function main() {
  const owner = new Client(OWNER);
  await owner.connect();

  // Arrange. The script owns its fixtures and clears them first, so running it twice says the same
  // thing as running it once — a verification that only passes on a pristine database verifies
  // nothing anybody can re-check.
  await owner.query(`DELETE FROM customers WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
  await owner.query(`
    INSERT INTO organizations (id, legal_name, slug)
    VALUES ($1,'Empresa A','empresa-a-rls'), ($2,'Empresa B','empresa-b-rls')
    ON CONFLICT (id) DO NOTHING`, [ORG_A, ORG_B]);
  // The application can delete no notice (no DELETE policy), so the previous run's go here.
  await owner.query(`DELETE FROM notification WHERE "userId" IN ($1, $2)`, [PERSON_A, PERSON_B]);
  await owner.query(`
    INSERT INTO users (id, email, "firstName", "lastName")
    VALUES ($1, 'persona-a-rls@example.com', 'Persona', 'A'), ($2, 'persona-b-rls@example.com', 'Persona', 'B')
    ON CONFLICT (id) DO NOTHING`, [PERSON_A, PERSON_B]);
  // Each a member of one company, and of no other: what a company's reach over its members' rows is
  // measured by. A run against a database without the policies may have left one more behind.
  await owner.query(
    `DELETE FROM user_organizations
      WHERE (user_id = $1 AND organization_id <> $2) OR (user_id = $3 AND organization_id <> $4)`,
    [PERSON_A, ORG_A, PERSON_B, ORG_B],
  );
  await owner.query(`
    INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2), ($3, $4)
    ON CONFLICT (user_id, organization_id) DO NOTHING`, [PERSON_A, ORG_A, PERSON_B, ORG_B]);
  await owner.query(`DELETE FROM push_subscription WHERE "userId" IN ($1, $2)`, [PERSON_A, PERSON_B]);
  // The passkey `verify:rls-runtime` signs in with and manages: `PERSON_A`'s, and nobody else's.
  await owner.query(`DELETE FROM passkeys WHERE "userId" IN ($1, $2)`, [PERSON_A, PERSON_B]);
  await owner.query(
    `INSERT INTO passkeys ("credentialID", "publicKey", counter, transports, "userId", name) VALUES ('cred-rls-a', 'a2V5', 0, 'internal', $1, 'Llave de A')`,
    [PERSON_A],
  );
  // A role of B for the invitations `verify:rls-runtime` sends, and none of theirs left from before.
  await owner.query(`DELETE FROM organization_invitations WHERE user_id IN ($1, $2)`, [PERSON_A, PERSON_B]);
  // The acceptances `verify:rls-runtime` records: the application may not delete them.
  await owner.query(`DELETE FROM legal_acceptances WHERE user_id IN ($1, $2)`, [PERSON_A, PERSON_B]);
  await owner.query(`
    INSERT INTO roles (id, name, permissions, organization_id) VALUES ($1, 'Lector RLS', 'invoices:read', $2), ($3, 'Contador RLS', 'invoices:read', $4)
    ON CONFLICT (id) DO NOTHING`, [ROLE_OF_B, ORG_B, ROLE_OF_A, ORG_A]);
  // `PERSON_A` holds a role in each company, for the principal `verify:rls-runtime` builds.
  await owner.query(`
    INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2), ($1, $3)
    ON CONFLICT (user_id, role_id) DO NOTHING`, [PERSON_A, ROLE_OF_A, ROLE_OF_B]);

  for (const [org, tag] of [[ORG_A, 'A'], [ORG_B, 'B']] as const) {
    await owner.query(
      `INSERT INTO customers (id, organization_id, email, "companyName")
       VALUES (uuid_generate_v4(), $1, $2, $3)`,
      [org, `cliente-${tag}@example.com`, `Cliente de ${tag}`],
    );
  }

  const totals = await owner.query(`SELECT count(*)::int AS n FROM customers`);
  console.log(`\n  Datos: ${totals.rows[0].n} clientes en total, repartidos entre dos empresas.\n`);

  const app = new Client(APP);
  await app.connect();

  // 1. No tenant context: nothing is visible. Absent context must mean no rows, never all rows.
  const blind = await app.query(`SELECT count(*)::int AS n FROM customers`);
  check('sin contexto de empresa no se ve ninguna fila', blind.rows[0].n, 0);

  // 2. Each tenant sees exactly its own.
  for (const [org, tag] of [[ORG_A, 'A'], [ORG_B, 'B']] as const) {
    await app.query(`SELECT set_config('app.current_organization', $1, false)`, [org]);
    const rows = await app.query(`SELECT "companyName" FROM customers ORDER BY 1`);
    check(`la empresa ${tag} ve solo sus clientes`, rows.rows.map((r) => r.companyName), [`Cliente de ${tag}`]);
  }

  // 3. Writing into another tenant is refused, not silently accepted.
  await app.query(`SELECT set_config('app.current_organization', $1, false)`, [ORG_A]);
  let refused = false;
  try {
    await app.query(
      `INSERT INTO customers (id, organization_id, email, "companyName")
       VALUES (uuid_generate_v4(), $1, 'intruso@example.com', 'Intruso')`,
      [ORG_B],
    );
  } catch (e) {
    refused = /row-level security/i.test((e as Error).message);
  }
  check('insertar en otra empresa es rechazado', refused, true);

  // 4. Updating somebody else's row cannot reach it at all.
  const updated = await app.query(
    `UPDATE customers SET "companyName" = 'Secuestrado' WHERE organization_id = $1`,
    [ORG_B],
  );
  check('actualizar filas de otra empresa no alcanza ninguna', updated.rowCount, 0);

  // 5. Child rows inherit the boundary: a line is only reachable through its own document.
  const invoiceA = await owner.query(
    `SELECT id FROM invoices WHERE organization_id = $1 LIMIT 1`, [ORG_A],
  );
  if (invoiceA.rows.length) {
    await app.query(`SELECT set_config('app.current_organization', $1, false)`, [ORG_B]);
    const lines = await app.query(
      `SELECT count(*)::int AS n FROM invoice_line_item WHERE "invoiceId" = $1`,
      [invoiceA.rows[0].id],
    );
    check('las líneas de una factura ajena no son visibles', lines.rows[0].n, 0);
  } else {
    console.log('  · sin facturas de ejemplo: la herencia de líneas se comprueba por su política');
    const policy = await owner.query(
      `SELECT count(*)::int AS n FROM pg_policies
       WHERE tablename = 'invoice_line_item' AND policyname = 'tenant_isolation'`,
    );
    check('invoice_line_item tiene política de aislamiento', policy.rows[0].n, 1);
  }

  // 6. Coverage: every table with a mandatory tenant column is protected, in every schema the
  // application owns.
  const unprotected = await owner.query(`
    SELECT c.table_schema, c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_name = c.table_name AND t.table_schema = c.table_schema AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = ANY($1::text[])
      AND c.column_name = 'organization_id'
      AND c.is_nullable = 'NO'
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = c.table_schema AND p.tablename = c.table_name AND p.policyname = 'tenant_isolation'
      )
    ORDER BY 1, 2`, [APPLICATION_SCHEMAS]);
  // Salvo las de identidad/tenencia DECLARADAS, cada una con su motivo escrito: una tabla que
  // relaciona a una persona con varias empresas (`user_organizations`) o que lee su destinatario
  // desde otra empresa (`organization_invitations`) lleva `organization_id` obligatorio y aun así
  // no puede llevar la política — se la ocultaría a quien debe verla —.
  // Y las de políticas propias (AUDIT-008), cuya fila es de dos empresas o de una persona: su
  // aislamiento lo comprueba 6-ter, política por política.
  const declaredCrossTenant = new Set([...CROSS_TENANT_TABLES, ...SCOPED_TABLES].map((entry) => entry.table));
  check('ninguna tabla con empresa obligatoria queda sin política',
    unprotected.rows
      .map((r: { table_schema: string; table_name: string }) => classifiedName(r.table_schema, r.table_name))
      .filter((table: string) => !declaredCrossTenant.has(table)),
    []);

  // 6-ante-bis. El dueño del esquema las mantiene sin ser superusuario, que ningún PostgreSQL
  // gestionado concede. Con FORCE las políticas también le aplican: una migración que corrigiera
  // filas no encontraría ninguna, sin decir nada, y `pg_dump` se negaría (R-14).
  const closedToOwner = await owner.query(`
    SELECT c.oid::regclass::text AS name FROM pg_class c
     WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
       AND NOT EXISTS (SELECT 1 FROM pg_policy p
                        WHERE p.polrelid = c.oid AND p.polname = 'schema_owner' AND p.polroles = ARRAY[c.relowner])
     ORDER BY 1`);
  check('el dueño del esquema puede mantener toda tabla con política (SELECT virtex_let_owner_maintain() al final de la migración)',
    closedToOwner.rows.map((r: { name: string }) => r.name), []);

  // 6-ter. Lo que `virtex_app` puede hacer en una tabla con RLS lo dicen sus políticas: un permiso
  // que ninguna usa no alcanza ninguna fila, o la alcanza por una política que no es de esta versión.
  // Así quedaron, por ejemplo, los cuatro de `verification_codes` cuando la tabla pasó a sus
  // funciones: solo los usaba `previous_version_sessions`, y un `SET` bastaba para usarlos (F-17).
  // `virtex_app` recibe los cuatro en toda tabla nueva por omisión, así que la migración que la
  // protege retira los que sus políticas no usan.
  const unusedPrivileges = await owner.query(`
    SELECT c.oid::regclass::text AS name, string_agg(p.privilege, ',' ORDER BY p.privilege) AS privileges
      FROM pg_class c
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(privilege)
     WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
       AND c.relnamespace::regnamespace::text = ANY($1::text[])
       AND (has_table_privilege('virtex_app', c.oid, p.privilege)
            OR (p.privilege <> 'DELETE' AND has_any_column_privilege('virtex_app', c.oid, p.privilege)))
       AND NOT EXISTS (
         SELECT 1 FROM pg_policy pol
          WHERE pol.polrelid = c.oid
            AND pol.polcmd IN ('*', CASE p.privilege WHEN 'SELECT' THEN 'r' WHEN 'INSERT' THEN 'a' WHEN 'UPDATE' THEN 'w' ELSE 'd' END)
            AND (pol.polroles @> ARRAY[0::oid] OR pol.polroles @> ARRAY[(SELECT oid FROM pg_roles WHERE rolname = 'virtex_app')]))
     GROUP BY 1 ORDER BY 1`, [APPLICATION_SCHEMAS]);
  check('todo permiso de virtex_app en una tabla con RLS lo usa alguna política suya',
    unusedPrivileges.rows.map((r: { name: string; privileges: string }) => `${r.name} ${r.privileges}`), []);

  // 6-bis. La comprobación de arriba solo puede ver las columnas que se llaman
  // `organization_id`. Catorce tablas se llamaban `"organizationId"` —sus entidades no declaraban
  // `name` y la estrategia por defecto de TypeORM la escribe así—, de modo que ni recibían
  // política ni aparecían como descubiertas: eran invisibles para el único control que las
  // buscaba. Se renombraron, y esto impide que el nombre vuelva a desviarse.
  const camelCase = await owner.query(`
    SELECT c.table_schema, c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_name = c.table_name AND t.table_schema = c.table_schema AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = ANY($1::text[]) AND c.column_name = 'organizationId'
    ORDER BY 1, 2`, [APPLICATION_SCHEMAS]);
  check('ninguna tabla nombra la empresa en camelCase',
    camelCase.rows.map((r: { table_schema: string; table_name: string }) => classifiedName(r.table_schema, r.table_name)), []);

  // ── 6-ter. TODA tabla clasificada, o el build falla ────────────────────────
  //
  // Las dos comprobaciones de arriba preguntan por el NOMBRE de una columna, y ese es el defecto
  // que esta cierra. Una tabla de inquilino cuya columna se llame de otro modo
  // (`consolidation_maps` lleva `parent_organization_id`), una hija que hereda el inquilino de su
  // padre y no tiene columna propia, o una vista materializada, son invisibles para ellas: ni
  // reciben política ni aparecen como descubiertas.
  //
  // Medido cuando se añadió esto: nueve tablas de inquilino sin ninguna política y sin figurar en
  // ningún informe — entre ellas `stock_items`, `stock_movements` y `vendor_payment`.
  //
  // Así que la pregunta se invierte: cada tabla base de cada esquema de la aplicación tiene que
  // estar en EXACTAMENTE uno de cuatro sitios — con política, heredando de un padre declarado,
  // global por diseño, o fontanería de identidad y tenencia. Lo que no esté en ninguno rompe el
  // build, y añadirla a una lista es una afirmación que alguien firma. La misma consulta y la misma
  // función que el arranque (`tenant-isolation.check.ts`): una sola idea de «cubierto».
  const baseTables: BaseTableRow[] = (await owner.query(BASE_TABLES_SQL)).rows;
  const gaps = coverageGaps(baseTables);

  const protectedTables = new Set<string>(
    baseTables.filter((row) => row.protected).map((row) => classifiedName(row.schema, row.table)),
  );
  const tableNames: string[] = baseTables
    .filter((row) => APPLICATION_SCHEMAS.includes(row.schema))
    .map((row) => classifiedName(row.schema, row.table));

  check('toda tabla está protegida o clasificada explícitamente', gaps.unclassified, []);
  // Un esquema nuevo nace fuera de la clasificación a menos que alguien lo declare.
  check('toda tabla vive en un esquema que la aplicación declara', gaps.undeclaredSchemas, []);

  // Una entrada de la clasificación que ya no corresponde a ninguna tabla es una lista
  // envejeciendo: se denuncia igual, porque una lista en la que nadie confía deja de leerse.
  const existing = new Set<string>(tableNames);
  const stale = [...CLASSIFIED_TABLE_NAMES].filter((table) => !existing.has(table)).sort();
  check('la clasificación no nombra tablas que ya no existen', stale, []);

  // Y una tabla declarada «sin inquilino» que ADEMÁS lleva política es una contradicción: o la
  // clasificación miente o la política sobra. En ambos casos alguien tiene que mirar. Cualquier
  // política, no solo `tenant_isolation`, y también RLS activado sin ninguna: una tabla con
  // políticas propias se declara en SCOPED_TABLES, donde se comprueba que rijan.
  const byName = new Map(baseTables.map((row) => [classifiedName(row.schema, row.table), row]));
  const contradictory = [...GLOBAL_TABLES, ...CROSS_TENANT_TABLES]
    .map((entry) => entry.table)
    .filter((table) => {
      const row = byName.get(table);
      return Boolean(row && (row.protected || row.rls || (row.policies ?? []).length));
    })
    .sort();
  check('ninguna tabla declarada sin inquilino lleva política', contradictory, []);

  // Las de políticas propias: RLS activado y forzado, cada política declarada instalada, y ninguna
  // que no se declare: toda política es permisiva, y una de más abriría por OR lo que las suyas
  // acotan. `tenant_isolation` incluida, salvo donde se declara.
  check('toda tabla con políticas propias tiene instaladas las suyas y ninguna más, con RLS forzado', gaps.scopedUnenforced, []);
  // Donde se declara (el rastro de filas, que la versión anterior reconoce por ella como tabla de
  // empresa), solo lee: la de una tabla de empresa normal es FOR ALL y le dejaría escribir.
  const scopedTenantPolicies = await owner.query(
    `SELECT CASE WHEN schemaname = 'public' THEN tablename ELSE schemaname || '.' || tablename END AS name, cmd
       FROM pg_policies WHERE policyname = 'tenant_isolation'`,
  );
  const declaresTenantPolicy = new Set(
    SCOPED_TABLES.filter((entry) => entry.companyReadNamedTenantIsolation).map((entry) => entry.table),
  );
  check(
    'una tabla con políticas propias que declara tenant_isolation la lleva solo para leer',
    scopedTenantPolicies.rows
      .filter((row: { name: string; cmd: string }) => declaresTenantPolicy.has(row.name) && row.cmd !== 'SELECT')
      .map((row: { name: string }) => row.name),
    [],
  );
  check(
    'toda tabla con políticas propias que lleva tenant_isolation la declara',
    SCOPED_TABLES.map((entry) => entry.table).filter((table) => protectedTables.has(table) && !declaresTenantPolicy.has(table)),
    [],
  );

  // Toda hija declarada tiene que tener política de verdad: declararla y no instalarla es
  // exactamente el silencio que esto viene a eliminar.
  const inheritedWithoutPolicy = INHERITED_TENANT_TABLES
    .map((entry) => entry.table)
    .filter((table) => existing.has(table) && !protectedTables.has(table))
    .sort();
  check('toda hija declarada tiene su política instalada', inheritedWithoutPolicy, []);

  // ── 6-quater. Las vistas materializadas, que RLS no puede alcanzar ─────────
  //
  // PostgreSQL no aplica políticas a una vista materializada: guarda sus propias filas, y las
  // políticas de las tablas base no llegan. Su aislamiento depende ENTERAMENTE del `WHERE` de
  // cada consulta, lo que las convierte en la única parte del producto sin red de seguridad.
  //
  // No se arregla con una política, así que se hace explícito: cada una se declara con su columna
  // de inquilino, y aparecer sin declarar rompe el build.
  const matviews = await owner.query(
    `SELECT schemaname, matviewname FROM pg_matviews WHERE schemaname = ANY($1::text[]) ORDER BY 1, 2`,
    [APPLICATION_SCHEMAS],
  );
  const declaredViews = new Set(MATERIALIZED_VIEWS.map((v) => v.view));
  const undeclaredViews = matviews.rows
    .map((r: { schemaname: string; matviewname: string }) => classifiedName(r.schemaname, r.matviewname))
    .filter((view: string) => !declaredViews.has(view))
    .sort();
  check('ninguna vista materializada queda sin declarar', undeclaredViews, []);

  for (const view of MATERIALIZED_VIEWS) {
    const column = await owner.query(
      `SELECT count(*)::int AS n
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid AND c.relname = $1 AND c.relkind = 'm'
        WHERE a.attname = $2 AND a.attnum > 0 AND NOT a.attisdropped`,
      [view.view, view.tenantColumn],
    );
    check(`${view.view} conserva su columna de inquilino "${view.tenantColumn}"`, column.rows[0].n, 1);
  }

  console.log(
    `  · ${protectedTables.size} tabla(s) con política; ` +
    `${SCOPED_TABLES.length} con políticas propias; ` +
    `${INHERITED_TENANT_TABLES.length} heredan de un padre declarado; ` +
    `${GLOBAL_TABLES.length} globales por diseño; ` +
    `${CROSS_TENANT_TABLES.length} de identidad/tenencia; ` +
    `${MATERIALIZED_VIEWS.length} vista(s) materializada(s) declarada(s).`,
  );

  await owner.query(`DELETE FROM customers WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);

  await app.end();
  await owner.end();

  console.log(failures === 0
    ? '\n✓ Aislamiento por empresa verificado contra la base de datos.\n'
    : `\n✗ ${failures} comprobaciones fallaron.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
