/**
 * Auditoría #33 — datos QA- para la evidencia en vivo del repositorio de archivos y de la factura
 * impresa. Todo pasa por la API HTTP real (con su escaneo antimalware) salvo el rol del lector,
 * que `qaMemberSession` escribe en la base, como en las demás evidencias.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { bootApplication, qaCompanySession, qaMemberSession } from '../../../../tools/verify/support/qa-company-session';
import { samplePdf } from '../../../../apps/backend/api/src/app/common/uploads/testing/sample-files';

const OUT = process.env.AUDITORIA_DIR ?? join(tmpdir(), 'auditoria-33');
let n = 0;
const key = () => ({ 'idempotency-key': `qa-33-documentos-${Date.now()}-${n++}` });

/** Un cuerpo multipart como el del navegador: un archivo y sus campos de texto. */
function multipart(fileName: string, mimeType: string, bytes: Buffer, fields: Record<string, string> = {}): { body: Buffer; type: string } {
  const boundary = `----qa33${Date.now().toString(16)}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${mimeType}\r\n\r\n`));
  parts.push(bytes);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${boundary}` };
}

async function main(): Promise<void> {
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'Docs33', 'pro', 'DO');
  if (!company.signedIn) throw new Error('owner did not sign in');
  const { call } = company;
  const log: string[] = [];
  const step = (label: string, status: number, detail: unknown = '') => {
    const line = `${label} → HTTP ${status}${detail === '' ? '' : ` ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`;
    log.push(line);
    console.log(line);
  };
  const post = (url: string, body?: unknown) => call('POST', url, body, key());
  const upload = async (fileName: string, mimeType: string, bytes: Buffer, fields: Record<string, string> = {}) => {
    const form = multipart(fileName, mimeType, bytes, fields);
    return call('POST', '/api/v1/documents/upload', form.body, { 'content-type': form.type });
  };

  // ── Repositorio: una carpeta, archivos corrientes y dos «plantillas» ──────────────────────────
  const folder = await post('/api/v1/documents/folders', { name: 'QA-33 Contratos' });
  const folderId = folder.json<{ id: string }>().id;
  step('Carpeta «QA-33 Contratos»', folder.statusCode);
  const lease = await upload('QA-33 contrato de arrendamiento.pdf', 'application/pdf', samplePdf(), { parentId: folderId });
  step('Archivo «QA-33 contrato de arrendamiento.pdf» en la carpeta', lease.statusCode, lease.statusCode >= 300 ? lease.body.slice(0, 300) : '');
  const notes = await upload('QA-33 notas de la reunión.txt', 'text/plain', Buffer.from('QA-33: notas limpias, sin nada que el antivirus reconozca.\n'));
  step('Archivo «QA-33 notas de la reunión.txt» en la raíz', notes.statusCode, notes.statusCode >= 300 ? notes.body.slice(0, 300) : '');
  const letterhead = await upload('QA-33 membrete de factura.pdf', 'application/pdf', samplePdf());
  const letterheadId = letterhead.json<{ id: string }>().id;
  step('Archivo «QA-33 membrete de factura.pdf» en la raíz', letterhead.statusCode);
  const tagged = await call('PATCH', `/api/v1/documents/${letterheadId}`, { templateType: 'INVOICE' });
  step('Marcado como plantilla de tipo «Factura» desde la columna Tipo', tagged.statusCode, tagged.json<{ templateType: string }>().templateType);
  const quoteModel = await upload('QA-33 modelo de cotización.pdf', 'application/pdf', samplePdf(), { templateType: 'QUOTE' });
  step('Subido desde la vista Plantillas como «Cotización»', quoteModel.statusCode, quoteModel.json<{ parentId: string }>().parentId ? 'archivado en la carpeta «Plantillas»' : 'en la raíz');

  // ── Un lector: ve documentos, no los gestiona ──────────────────────────────────────────────────
  const reader = await qaMemberSession(app, company, 'LectorDocs', ['documents:view']);
  step('Miembro «QA LectorDocs» con solo documents:view', reader.signedIn ? 200 : 500);
  const readerUpload = await (async () => {
    const form = multipart('QA-33 intento del lector.txt', 'text/plain', Buffer.from('QA-33\n'));
    return reader.call('POST', '/api/v1/documents/upload', form.body, { 'content-type': form.type });
  })();
  step('El lector intenta subir un archivo por la API', readerUpload.statusCode, readerUpload.body.slice(0, 200));

  // ── Una factura B02 emitida, para imprimirla antes y después de cambiar la empresa ─────────────
  const range = await post('/api/v1/einvoicing/regime/ranges', { documentType: 'B02', startsAt: 1, endsAt: 100, validUntil: `${new Date().getUTCFullYear() + 1}-12-31` });
  step('Rango B02 autorizado', range.statusCode);
  const customer = await post('/api/v1/customers', { companyName: 'QA-33 Colmado La Esquina', country: 'DO' });
  const customerId = customer.json<{ id: string }>().id;
  step('Cliente «QA-33 Colmado La Esquina»', customer.statusCode);
  const today = company.day(0);
  const created = await post('/api/v1/invoices', {
    customerId,
    issueDate: today,
    dueDate: company.day(30),
    fiscalDocumentType: 'B02',
    lineItems: [{ description: 'QA-33 Servicio de mantenimiento', quantity: 1, unitPrice: 1000, taxRate: 0.18, taxTreatment: 'TAXED', isService: true }],
  });
  const view = created.json<{ id: string; invoiceNumber: string; status: string }>();
  step('Factura borrador', created.statusCode, created.statusCode >= 300 ? created.body.slice(0, 300) : view.invoiceNumber);
  const issued = view.status === 'DRAFT' ? await post(`/api/v1/invoices/${view.id}/issue`, { fiscalDocumentType: 'B02' }) : created;
  step('Factura emitida con B02', issued.statusCode, issued.statusCode >= 300 ? issued.body.slice(0, 300) : '');

  const profileBefore = await call('GET', '/api/v1/organizations/profile');
  const before = await call('GET', `/api/v1/invoices/${view.id}/print`);
  writeFileSync(`${OUT}/factura-antes.html`, before.body);
  step('Representación impresa ANTES de cambiar la dirección', before.statusCode, profileBefore.json<{ address: string }>().address);

  const moved = await call('PATCH', '/api/v1/organizations/profile', { address: 'Av. QA-33 Nueva Dirección 99' });
  step('La empresa cambia su dirección en el perfil', moved.statusCode, moved.json<{ address: string }>().address);
  const after = await call('GET', `/api/v1/invoices/${view.id}/print`);
  writeFileSync(`${OUT}/factura-despues.html`, after.body);
  step('Representación impresa de LA MISMA factura DESPUÉS', after.statusCode);

  const people = await company.query<{ email: string }>(
    `SELECT u.email FROM users u JOIN user_organizations uo ON uo.user_id = u.id WHERE uo.organization_id = $1 ORDER BY u.email`,
    [company.organizationId],
  );
  const invoiceRow = await company.query<{ invoice_number: string; fiscal_number: string; status: string }>(
    `SELECT "invoiceNumber" AS invoice_number, fiscal_number, status FROM invoices WHERE id = $1`,
    [view.id],
  );
  const [org] = await company.query<{ slug: string }>(`SELECT slug FROM organizations WHERE id = $1`, [company.organizationId]);
  writeFileSync(
    `${OUT}/company.json`,
    JSON.stringify({ organizationId: company.organizationId, slug: org?.slug, invoiceId: view.id, invoice: invoiceRow[0], people, letterheadId, folderId }, null, 2),
  );
  writeFileSync(`${OUT}/flow.txt`, log.join('\n') + '\n');
  await app.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
