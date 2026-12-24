/**
 * Auditoría #33 — H-07: quitar a una persona de la empresa depende de tablas de otros módulos.
 *
 * `UsersService.remove` borra la identidad cuando la persona no pertenece a otra empresa, con el
 * comentario «Nothing else refers to this person». En la base, 30 claves foráneas de otros módulos
 * apuntan a `users`; 10 son NO ACTION y una es NOT NULL con ON DELETE SET NULL.
 *
 * Sobre la empresa QA-DOCS33 de seed-33.ts (ya existe: no se crea otra ni se purgan las de prueba):
 *   1. dos miembros QA: «Pasante33», sin historial, y «Vendedora33», con UNA notificación creada
 *      por el servicio de notificaciones del producto, como la crea una solicitud de aprobación;
 *   2. el propietario inicia sesión por la API real, hace el step-up que pide el borrado y elimina
 *      a los dos con DELETE /api/v1/users/:id;
 *   3. se comprueba en la base qué quedó de cada uno;
 *   4. demostración a nivel de base, en una transacción que se deshace (ROLLBACK): una evidencia de
 *      auditoría subida por la persona convierte el borrado en un error 23502 que el filtro de
 *      errores no traduce.
 *
 * No sale nada del equipo: correo al buzón de desarrollo, datos QA-, y la demostración 4 se deshace.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { NotificationsService } from '../../../../apps/backend/api/src/app/notifications/notifications.service';
import { QA_OWNER_PASSWORD, bootApplication, qaMemberSession } from '../../../../tools/verify/support/qa-company-session';

const OUT = process.env.AUDITORIA_DIR ?? join(tmpdir(), 'auditoria-33');
const company = JSON.parse(readFileSync(`${OUT}/company.json`, 'utf8')) as { organizationId: string; people: Array<{ email: string }> };
const ownerEmail = company.people.find((person) => person.email.startsWith('qa-docs33'))?.email ?? '';
const log: string[] = [];
const step = (line: string) => {
  log.push(line);
  console.log(line);
};

type Jar = Record<string, string>;
function cookiesOf(header: string[] | string | undefined): Jar {
  const out: Jar = {};
  for (const raw of Array.isArray(header) ? header : header ? [header] : []) {
    const [pair] = raw.split(';');
    const index = pair.indexOf('=');
    out[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
  }
  return out;
}

async function main(): Promise<void> {
  if (!ownerEmail) throw new Error('company.json no tiene al propietario de QA-DOCS33');
  const app = await bootApplication();
  const ds = app.get(DataSource);
  const organizationId = company.organizationId;

  // 1. Dos miembros QA en la empresa existente.
  // Una ejecución anterior pudo dejar ya a Vendedora33 (su borrado falla): se reutiliza en vez de
  // crear otra con el mismo nombre.
  const previous = existsSync(`${OUT}/usuarios-borrado-33.json`)
    ? (JSON.parse(readFileSync(`${OUT}/usuarios-borrado-33.json`, 'utf8')) as { vendedora?: string })
    : {};
  const [kept] = previous.vendedora
    ? await ds.query(`SELECT 1 AS present FROM user_organizations WHERE user_id = $1 AND organization_id = $2`, [previous.vendedora, organizationId])
    : [];
  const pasante = await qaMemberSession(app, { organizationId }, 'Pasante33', ['invoices:view']);
  let vendedora: { userId: string; signedIn: boolean };
  if (kept && previous.vendedora) {
    vendedora = { userId: previous.vendedora, signedIn: true };
  } else {
    vendedora = await qaMemberSession(app, { organizationId }, 'Vendedora33', ['invoices:view', 'invoices:create']);
    await app.get(NotificationsService).createLocalizedNotification(vendedora.userId, 'es', {
      titleKey: 'notifications.approval.requested.title',
      bodyKey: 'notifications.approval.requested.body_step',
      params: { documentKey: 'approvals.document_types.INVOICE', amount: 'DOP 1,500.00', step: 1 },
      link: '/approvals',
      organizationId,
    });
  }
  const [notices] = await ds.query(`SELECT count(*)::int AS n FROM notification WHERE "userId" = $1`, [vendedora.userId]);
  step(`1. Miembros QA en QA-DOCS33: Pasante33 (nuevo, sin historial) y Vendedora33 (${kept ? 'de la ejecución anterior' : 'nueva'}, ${notices.n} notificación creada por NotificationsService)`);

  // 2. El propietario, por la API real: login, step-up y los dos borrados.
  const server = app.getHttpAdapter().getInstance();
  const remoteAddress = `127.33.${(Date.now() >> 8) & 0xff}.${Date.now() & 0xff}`;
  const login = await server.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: ownerEmail, password: QA_OWNER_PASSWORD }, remoteAddress });
  const jar = cookiesOf(login.headers['set-cookie'] as string[] | undefined);
  const call = async (method: 'POST' | 'DELETE' | 'GET', url: string, payload?: unknown) => {
    const response = await server.inject({
      method,
      url,
      payload: payload as never,
      remoteAddress,
      headers: {
        cookie: Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; '),
        'x-xsrf-token': jar['XSRF-TOKEN'] ?? jar['__Host-XSRF-TOKEN'],
        'accept-language': 'es',
      },
    });
    for (const [name, value] of Object.entries(cookiesOf(response.headers['set-cookie'] as string[] | undefined))) {
      if (value === '') delete jar[name];
      else jar[name] = value;
    }
    return response;
  };
  // El token del step-up es de un solo uso (auth.step_up_token_already_used): uno por borrado,
  // como lo pide el cliente web antes de cada eliminación.
  const stepUp = () => call('POST', '/api/v1/auth/step-up', { scope: 'delete_account', password: QA_OWNER_PASSWORD });
  const firstStepUp = await stepUp();
  step(`2. Propietario: login HTTP ${login.statusCode}, step-up «delete_account» HTTP ${firstStepUp.statusCode}`);

  const removePasante = await call('DELETE', `/api/v1/users/${pasante.userId}`);
  step(`   DELETE /api/v1/users/<Pasante33>  → HTTP ${removePasante.statusCode} ${removePasante.body.slice(0, 160)}`);
  const secondStepUp = await stepUp();
  step(`   step-up «delete_account» de nuevo → HTTP ${secondStepUp.statusCode}`);
  const removeVendedora = await call('DELETE', `/api/v1/users/${vendedora.userId}`);
  step(`   DELETE /api/v1/users/<Vendedora33> → HTTP ${removeVendedora.statusCode} ${removeVendedora.body.slice(0, 400)}`);

  // 3. Qué quedó de cada uno.
  const left = async (userId: string) => {
    const [row] = await ds.query(
      `SELECT (SELECT count(*) FROM users WHERE id = $1)::int AS identidad,
              (SELECT count(*) FROM user_organizations WHERE user_id = $1 AND organization_id = $2)::int AS membresia,
              (SELECT count(*) FROM user_roles WHERE user_id = $1)::int AS roles,
              (SELECT count(*) FROM notification WHERE "userId" = $1)::int AS notificaciones`,
      [userId, organizationId],
    );
    return row as { identidad: number; membresia: number; roles: number; notificaciones: number };
  };
  step(`3. Pasante33 después del borrado: ${JSON.stringify(await left(pasante.userId))}`);
  step(`   Vendedora33 después del borrado: ${JSON.stringify(await left(vendedora.userId))}`);

  // 4. Demostración a nivel de base (ROLLBACK): evidencia de auditoría subida por la persona.
  const runner = ds.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  try {
    await runner.query(`SELECT set_config('app.current_organization', $1, true)`, [organizationId]);
    const [auditor] = await runner.query(
      `INSERT INTO users ("firstName", "lastName", email, status, organization_id, is_email_verified)
       VALUES ('QA', 'Auditora33', $1, 'ACTIVE', $2, true) RETURNING id`,
      [`qa-auditora33-${Date.now()}@example.test`, organizationId],
    );
    const [year] = await runner.query(`SELECT id FROM fiscal_years WHERE organization_id = $1 ORDER BY start_date LIMIT 1`, [organizationId]);
    const [journal] = await runner.query(`SELECT id FROM journals WHERE organization_id = $1 ORDER BY code LIMIT 1`, [organizationId]);
    const [adjustment] = await runner.query(
      `INSERT INTO proposed_audit_adjustments (organization_id, fiscal_year_id, date, description, lines, journal_id)
       VALUES ($1, $2, CURRENT_DATE, 'QA-33 ajuste propuesto', '[]'::jsonb, $3) RETURNING id`,
      [organizationId, year?.id, journal?.id],
    );
    await runner.query(
      `INSERT INTO proposed_adjustment_evidence (proposed_adjustment_id, file_name, file_type, file_size, storage_key, uploaded_by_user_id)
       VALUES ($1, 'QA-33 papel de trabajo.pdf', 'application/pdf', 1024, 'audit-evidence/qa-33', $2)`,
      [adjustment.id, auditor.id],
    );
    await runner.query(`SAVEPOINT antes_de_borrar`);
    try {
      await runner.query(`DELETE FROM users WHERE id = $1`, [auditor.id]);
      step('4. Borrar a una persona con evidencia de auditoría (en transacción): se borró sin error');
    } catch (error) {
      const failure = error as { code?: string; driverError?: { code?: string }; message: string };
      step(`4. Borrar a una persona con evidencia de auditoría (en transacción, ROLLBACK): SQLSTATE ${failure.driverError?.code ?? failure.code} — ${failure.message}`);
      await runner.query(`ROLLBACK TO SAVEPOINT antes_de_borrar`);
    }
  } finally {
    await runner.rollbackTransaction();
    await runner.release();
  }

  writeFileSync(`${OUT}/usuarios-borrado-flow.txt`, log.join('\n') + '\n');
  writeFileSync(
    `${OUT}/usuarios-borrado-33.json`,
    JSON.stringify({ organizationId, pasante: pasante.userId, vendedora: vendedora.userId, delete: { pasante: removePasante.statusCode, vendedora: removeVendedora.statusCode, body: removeVendedora.body } }, null, 2),
  );
  await app.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
