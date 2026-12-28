/**
 * Auditoría #33 — H-07, segunda parte: los dos casos que completan la prueba.
 *
 *   A. «Consultora33», con UNA notificación igual que Vendedora33, pero miembro también de otra
 *      empresa QA: el mismo DELETE desde QA-DOCS33 sí funciona, porque ya no se borra la identidad.
 *      El resultado de quitar a alguien de ESTA empresa depende de si pertenece a OTRA.
 *   B. «Auditora33», que subió una evidencia de auditoría: el DELETE por la API real. Proponer un
 *      ajuste exige un ejercicio cerrado, así que la propuesta y su evidencia se escriben por SQL
 *      (las mismas columnas que escribe AuditAdjustmentsService.addEvidence); se borran al final
 *      y se repite el DELETE, que entonces sí funciona.
 *
 * Datos QA-, correo al buzón de desarrollo, nada sale del equipo.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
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
  const app = await bootApplication();
  const ds = app.get(DataSource);
  const organizationId = company.organizationId;
  const notify = (userId: string) =>
    app.get(NotificationsService).createLocalizedNotification(userId, 'es', {
      titleKey: 'notifications.approval.requested.title',
      bodyKey: 'notifications.approval.requested.body_step',
      params: { documentKey: 'approvals.document_types.INVOICE', amount: 'DOP 1,500.00', step: 1 },
      link: '/approvals',
      organizationId,
    });

  // El propietario de QA-DOCS33, por la API real.
  const server = app.getHttpAdapter().getInstance();
  const remoteAddress = `127.34.${(Date.now() >> 8) & 0xff}.${Date.now() & 0xff}`;
  const login = await server.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: ownerEmail, password: QA_OWNER_PASSWORD }, remoteAddress });
  const jar = cookiesOf(login.headers['set-cookie'] as string[] | undefined);
  const call = async (method: 'POST' | 'DELETE', url: string, payload?: unknown) => {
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
  const remove = async (userId: string) => {
    const stepUp = await call('POST', '/api/v1/auth/step-up', { scope: 'delete_account', password: QA_OWNER_PASSWORD });
    const response = await call('DELETE', `/api/v1/users/${userId}`);
    return { stepUp: stepUp.statusCode, status: response.statusCode, body: response.body.slice(0, 300) };
  };
  const left = async (userId: string) => {
    const [row] = await ds.query(
      `SELECT (SELECT count(*) FROM users WHERE id = $1)::int AS identidad,
              (SELECT count(*) FROM user_organizations WHERE user_id = $1 AND organization_id = $2)::int AS membresia_docs33,
              (SELECT count(*) FROM user_organizations WHERE user_id = $1)::int AS membresias,
              (SELECT count(*) FROM notification WHERE "userId" = $1)::int AS notificaciones`,
      [userId, organizationId],
    );
    return JSON.stringify(row);
  };
  step(`Propietario de QA-DOCS33: login HTTP ${login.statusCode}`);

  // A. La misma notificación, pero la persona pertenece también a otra empresa QA.
  const [other] = await ds.query(
    `SELECT o.id FROM organizations o
      WHERE o.id <> $1 AND EXISTS (SELECT 1 FROM users u WHERE u.organization_id = o.id AND u.email LIKE '%@example.test')
      ORDER BY o.created_at DESC LIMIT 1`,
    [organizationId],
  );
  const consultora = await qaMemberSession(app, { organizationId }, 'Consultora33', ['invoices:view'], [{ organizationId: other.id, permissions: ['invoices:view'] }]);
  await notify(consultora.userId);
  step(`A. Consultora33: miembro de QA-DOCS33 y de otra empresa QA, 1 notificación → antes ${await left(consultora.userId)}`);
  const removedConsultora = await remove(consultora.userId);
  step(`   step-up HTTP ${removedConsultora.stepUp}; DELETE /api/v1/users/<Consultora33> → HTTP ${removedConsultora.status} ${removedConsultora.body}`);
  step(`   después ${await left(consultora.userId)}`);

  // B. Una evidencia de auditoría subida por la persona.
  const auditora = await qaMemberSession(app, { organizationId }, 'Auditora33', ['audit:view_trail', 'audit:propose_adjustment']);
  const created = await ds.transaction(async (manager) => {
    await manager.query(`SELECT set_config('app.current_organization', $1, true)`, [organizationId]);
    const [year] = await manager.query(`SELECT id FROM fiscal_years WHERE organization_id = $1 ORDER BY start_date LIMIT 1`, [organizationId]);
    const [journal] = await manager.query(`SELECT id FROM journals WHERE organization_id = $1 ORDER BY code LIMIT 1`, [organizationId]);
    const [adjustment] = await manager.query(
      `INSERT INTO proposed_audit_adjustments (organization_id, fiscal_year_id, date, description, lines, journal_id, proposer_id)
       VALUES ($1, $2, CURRENT_DATE, 'QA-33 ajuste propuesto (H-07)', '[]'::jsonb, $3, $4) RETURNING id`,
      [organizationId, year.id, journal.id, auditora.userId],
    );
    const [evidence] = await manager.query(
      `INSERT INTO proposed_adjustment_evidence (proposed_adjustment_id, file_name, file_type, file_size, storage_key, uploaded_by_user_id)
       VALUES ($1, 'QA-33 papel de trabajo.pdf', 'application/pdf', 1024, 'audit-evidence/qa-33-h07', $2) RETURNING id`,
      [adjustment.id, auditora.userId],
    );
    return { adjustmentId: adjustment.id as string, evidenceId: evidence.id as string };
  });
  step(`B. Auditora33: propuesta de ajuste y evidencia escritas por SQL (proponer exige un ejercicio cerrado) → antes ${await left(auditora.userId)}`);
  const removedAuditora = await remove(auditora.userId);
  step(`   step-up HTTP ${removedAuditora.stepUp}; DELETE /api/v1/users/<Auditora33> → HTTP ${removedAuditora.status} ${removedAuditora.body}`);
  step(`   después ${await left(auditora.userId)}`);

  await ds.transaction(async (manager) => {
    await manager.query(`SELECT set_config('app.current_organization', $1, true)`, [organizationId]);
    await manager.query(`DELETE FROM proposed_adjustment_evidence WHERE id = $1`, [created.evidenceId]);
    await manager.query(`DELETE FROM proposed_audit_adjustments WHERE id = $1`, [created.adjustmentId]);
  });
  const retried = await remove(auditora.userId);
  step(`   sin la evidencia (borrada por SQL): step-up HTTP ${retried.stepUp}; DELETE → HTTP ${retried.status} ${retried.body}`);
  step(`   después ${await left(auditora.userId)}`);

  writeFileSync(`${OUT}/usuarios-borrado-2-flow.txt`, log.join('\n') + '\n');
  await app.close();
}

main().catch((error) => {
  console.error(error);
  writeFileSync(`${OUT}/usuarios-borrado-2-flow.txt`, log.join('\n') + `\nERROR: ${(error as Error).message}\n`);
  process.exit(1);
});
