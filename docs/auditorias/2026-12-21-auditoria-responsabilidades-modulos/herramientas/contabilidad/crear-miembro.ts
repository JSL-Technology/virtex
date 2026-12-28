/** Un miembro QA con una lista de permisos, escrito en la base (como `qaMemberSession`), sin arrancar la aplicación. Uso: <empresa> <clave> <apellido> <permisos,…> */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import * as argon2 from 'argon2';
import { Client } from 'pg';
const FILE = join(
  process.env.AUDITORIA_DIR ?? join(tmpdir(), 'auditoria-33'),
  'contabilidad/datos/empresas.json',
);
(async () => {
  const [company, key, label, perms] = process.argv.slice(2);
  const all = JSON.parse(readFileSync(FILE, 'utf8'));
  const org = all[company].organizationId;
  const c = new Client({
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE ?? process.env.DB_NAME,
  });
  await c.connect();
  const email = `qa-${key}-${company.toLowerCase()}-${Date.now()}@example.test`;
  const role = (
    await c.query(
      `INSERT INTO "roles" ("name","description","permissions","is_system_role","organization_id") VALUES ($1,$2,$3,false,$4) RETURNING id`,
      [`QA-${label}`, 'QA: rol de prueba', perms, org],
    )
  ).rows[0];
  const user = (
    await c.query(
      `INSERT INTO "users" ("firstName","lastName","email","status","organization_id","is_email_verified") VALUES ('QA',$1,$2,'ACTIVE',$3,true) RETURNING id`,
      [label, email, org],
    )
  ).rows[0];
  await c.query(
    `INSERT INTO "user_security" ("user_id","password_hash") VALUES ($1,$2)`,
    [user.id, await argon2.hash('QaMiembro!2026', { type: argon2.argon2id })],
  );
  await c.query(
    `INSERT INTO "user_organizations" ("user_id","organization_id") VALUES ($1,$2)`,
    [user.id, org],
  );
  await c.query(
    `INSERT INTO "user_roles" ("user_id","role_id") VALUES ($1,$2)`,
    [user.id, role.id],
  );
  all[company][key] = email;
  writeFileSync(FILE, JSON.stringify(all, null, 1), { mode: 0o600 });
  console.log(
    'miembro creado:',
    company,
    key,
    perms.split(',').length,
    'permisos',
  );
  await c.end();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
