/**
 * Una persona QA- por cada rol de fábrica, y una más que solo puede ver, en la empresa QA-DOCS33. Las usan las
 * comprobaciones en vivo que entran «con la persona adecuada» en vez de con quien administra la empresa.
 *   QA_PASSWORD_2=… DB_HOST=… DB_USERNAME=… DB_PASSWORD=… DB_NAME=… AUDITORIA_DIR=… node correcciones/personas-por-rol.mjs
 * Se puede repetir: quien ya existe se queda como está. Escribe `visual/seed/roles.json` (correos QA, sin contraseñas).
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '../../../../../..');
const require = createRequire(join(REPO, 'package.json'));
const argon2 = require('argon2');
const { Client } = require('pg');

const { organizationId } = JSON.parse(readFileSync(join(process.env.AUDITORIA_DIR, 'company.json'), 'utf8'));
const password = process.env.QA_PASSWORD_2;
if (!password) throw new Error('falta QA_PASSWORD_2');

/** Todo permiso cuyo nombre es «ver»: los del catálogo, leídos de él. */
const PERMISSIONS = join(REPO, 'apps/backend/api/src/app/shared/permissions');
const catalogue = readdirSync(PERMISSIONS).filter((file) => file.endsWith('.permissions.ts')).map((file) => readFileSync(join(PERMISSIONS, file), 'utf8')).join('\n');
const reading = [...new Set([...catalogue.matchAll(/'([a-z_]+:view[a-z_]*)'/g)].map((match) => match[1]))].sort();

const PEOPLE = [
  { who: 'miembro', role: 'MEMBER' },
  { who: 'vendedor', role: 'SELLER' },
  { who: 'contador', role: 'ACCOUNTANT' },
  { who: 'solo-lectura', permissions: reading },
];

const db = new Client({ host: process.env.DB_HOST ?? 'localhost', port: Number(process.env.DB_PORT ?? 5432), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
await db.connect();
const one = async (sql, values) => (await db.query(sql, values)).rows[0];
const people = {};
try {
  await db.query('BEGIN');
  for (const { who, role, permissions } of PEOPLE) {
    const email = `qa-rol-${who}-${organizationId.slice(0, 8)}@example.test`;
    people[who] = email;
    if (await one('SELECT 1 AS here FROM users WHERE email = $1', [email])) continue;
    const held = role
      ? await one('SELECT id FROM roles WHERE organization_id = $1 AND name = $2 AND is_system_role', [organizationId, role])
      : await one(
          'INSERT INTO roles (name, description, permissions, is_system_role, organization_id) VALUES ($1, $2, $3, false, $4) RETURNING id',
          [`QA-${who}`, 'QA: solo ver', permissions.join(','), organizationId],
        );
    const user = await one(
      `INSERT INTO users ("firstName", "lastName", email, status, organization_id, is_email_verified) VALUES ('QA', $1, $2, 'ACTIVE', $3, true) RETURNING id`,
      [who, email, organizationId],
    );
    await db.query('INSERT INTO user_security (user_id, password_hash) VALUES ($1, $2)', [user.id, await argon2.hash(password, { type: argon2.argon2id })]);
    await db.query('INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)', [user.id, organizationId]);
    await db.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [user.id, held.id]);
  }
  await db.query('COMMIT');
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally {
  await db.end();
}
const out = join(process.env.AUDITORIA_DIR, 'visual/seed');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'roles.json'), JSON.stringify(people, null, 2));
console.log(`${Object.keys(people).join(', ')} · ${reading.length} permisos de ver`);
