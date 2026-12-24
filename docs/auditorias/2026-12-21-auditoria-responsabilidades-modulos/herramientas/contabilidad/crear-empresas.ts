/**
 * Auditoría de Contabilidad — dos empresas QA nuevas por el camino del alta de pago, con su propietario y un
 * Contador con el rol de fábrica:
 *   - CONTA33P: para las pruebas que alteran la empresa (libro por defecto, fusiones, cierres).
 *   - CONTA33: los flujos normales. Se crea al final para que conserve su RNC sintético.
 * Sin efectos externos: datos QA-, correos example.test.
 */
import { writeFileSync } from 'node:fs';
import * as argon2 from 'argon2';
import { DataSource } from 'typeorm';
import {
  bootApplication,
  qaCompanySession,
} from '../../../../../tools/verify/support/qa-company-session';

const OUT = process.argv[2];

async function main(): Promise<void> {
  const app = await bootApplication();
  const ds = app.get(DataSource);
  const out: Record<string, unknown> = {};
  for (const label of ['Conta33P', 'Conta33']) {
    const company = await qaCompanySession(app, label, 'pro', 'DO');
    const [owner] = await ds.query(
      `SELECT email FROM users WHERE organization_id = $1 ORDER BY email LIMIT 1`,
      [company.organizationId],
    );
    const [role] = await ds.query(
      `SELECT id, name FROM roles WHERE organization_id = $1 AND name IN ('ACCOUNTANT', 'Contador')`,
      [company.organizationId],
    );
    const email = `qa-contador-${label.toLowerCase()}-${Date.now()}@example.test`;
    const [user] = await ds.query(
      `INSERT INTO "users" ("firstName", "lastName", "email", "status", "organization_id", "is_email_verified")
       VALUES ('QA', $1, $2, 'ACTIVE', $3, true) RETURNING "id"`,
      [`Contador ${label}`, email, company.organizationId],
    );
    await ds.query(
      `INSERT INTO "user_security" ("user_id", "password_hash") VALUES ($1, $2)`,
      [user.id, await argon2.hash('QaMiembro!2026', { type: argon2.argon2id })],
    );
    await ds.query(
      `INSERT INTO "user_organizations" ("user_id", "organization_id") VALUES ($1, $2)`,
      [user.id, company.organizationId],
    );
    await ds.query(
      `INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`,
      [user.id, role.id],
    );
    out[label] = {
      organizationId: company.organizationId,
      owner: owner.email,
      accountant: email,
      accountantRole: role,
      hoy: company.day(0),
    };
    console.log(
      label,
      'propietario entra:',
      company.signedIn,
      '· rol de fábrica:',
      role?.name,
      '· hoy',
      company.day(0),
    );
  }
  writeFileSync(OUT, JSON.stringify(out, null, 1), { mode: 0o600 });
  await app.close();
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
