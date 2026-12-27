import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';

import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { createTestTaxpayer } from '../../common/database/testing/test-taxpayer';
import { stateTestBooksCurrency } from '../../organizations/contracts/organization-settings.testing';
import { I18nService } from '../../i18n/i18n.service';
import { runWithLanguage } from '../../i18n/request-locale';
import { FiscalArchiveService } from './fiscal-archive.service';

/**
 * R-06 (audit 2026-12-18): before a company is closed, or when the authority asks, its fiscal
 * documents have to be handed over whole. This opens the ZIP with another program and checks what a
 * person would: every signed XML byte for byte, its answers, the index and the digests.
 */
describeWithDb('the electronic fiscal archive', () => {
  let db: AppRoleHarness;
  let service: FiscalArchiveService;
  let organizationId: string;
  /** The company's RNC, drawn for this run: a fixed one is shared with other suites (`UQ_organizations_tax_id_country`). */
  let rnc: string;
  let otherOrganizationId: string;
  let folder: string;

  const SIGNED = '<?xml version="1.0" encoding="UTF-8"?><ECF><Emisor>Peña &amp; Cía</Emisor><Signature/></ECF>';

  const submission = async (org: string, fields: { number: string | null; createdAt: string; payload: string | null; status?: string; type?: string }) => {
    const id = await newId(db.admin);
    const invoiceId = await newId(db.admin);
    const customerId = await newId(db.admin);
    await db.admin.query(`INSERT INTO customers (id, organization_id, "companyName") VALUES ($1, $2, 'Cliente, S.R.L.')`, [customerId, org]);
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", fiscal_number, fiscal_document_type, "customerName", customer_tax_id, customer_tax_id_type, customer_tax_id_country, "issueDate", "dueDate", subtotal, tax, total, total_in_base_currency, balance, status, currency_code, version, customer_id)
       VALUES ($1, $2, $3, $4, $5, 'Cliente, S.R.L.', '101010632', 'RNC', 'DO', $6::date, $6::date, 100, 18, 118, 118, 118, 'Pending', 'DOP', 1, $7)`,
      [invoiceId, org, `F-${invoiceId.slice(0, 8)}`, fields.number, fields.type ?? 'E31', fields.createdAt.slice(0, 10), customerId],
    );
    await db.admin.query(
      `INSERT INTO fiscal_submissions (id, organization_id, invoice_id, country_code, regime, fiscal_number, document_type, status, tracking_id, payload, sealed_at, response, created_at, sent_at)
       VALUES ($1, $2, $3, 'DO', 'ECF', $4, $5, $6, 'TRACK-1', $7, CASE WHEN $7::text IS NULL THEN NULL ELSE $8::timestamptz END, '{"estado":"Aceptado"}', $8, $8)`,
      [id, org, invoiceId, fields.number, fields.type ?? 'E31', fields.status ?? 'ACCEPTED', fields.payload, fields.createdAt],
    );
    return id;
  };

  const received = async (org: string, number: string, issuer: string, receivedAt: string, status = 'RECEIVED') =>
    db.admin.query(
      `INSERT INTO received_fiscal_documents (id, organization_id, country_code, kind, issuer_tax_id, issuer_name, document_number, document_type, issue_date, total, status, payload, acknowledgement, received_at)
       VALUES ($1, $2, 'DO', 'FISCAL_DOCUMENT', $3, 'Suplidora', $4, '31', $5::date, 50, $6, $7, '<ARECF/>', $5)`,
      [await newId(db.admin), org, issuer, number, receivedAt, status, `<ECF>${issuer}</ECF>`],
    );

  /** Downloads `period`, opens it with another program, and returns its files by path. */
  const open = async (period: string, language: 'es' | 'en' = 'es') => {
    const { fileName, stream } = await runWithLanguage(language, () => service.download(organizationId, period));
    const into = mkdtempSync(join(folder, 'x-'));
    writeFileSync(join(into, 'a.zip'), await buffer(stream));
    execFileSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2])', join(into, 'a.zip'), into]);
    rmSync(join(into, 'a.zip'));
    const files = (readdirSync(into, { recursive: true, withFileTypes: true }) as Array<{ isFile(): boolean; parentPath: string; name: string }>)
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(into.length + 1))
      .sort();
    return { fileName, into, files, text: (path: string) => readFileSync(join(into, path), 'utf8') };
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    folder = mkdtempSync(join(tmpdir(), 'fiscal-archive-'));
    service = new FiscalArchiveService(db.uow, new I18nService());
    ({ id: organizationId, taxId: rnc } = await createTestTaxpayer(db.admin, 'QA-ARCHIVO'));
    otherOrganizationId = await createTestOrganization(db.admin, 'QA-ARCHIVO-OTRA');

    const accepted = await submission(organizationId, { number: 'E310000000001', createdAt: '2026-11-30T15:00:00Z', payload: SIGNED });
    await db.admin.query(
      `INSERT INTO fiscal_counterparty_deliveries (id, organization_id, submission_id, country_code, fiscal_number, document_type, counterparty_tax_id, status, acknowledgement, acknowledged_at, delivered_at)
       VALUES ($1, $2, $3, 'DO', 'E310000000001', 'E31', '101010632', 'DELIVERED', '<ARECF>firmado</ARECF>', now(), now())`,
      [await newId(db.admin), organizationId, accepted],
    );
    await submission(organizationId, { number: 'E310000000002', createdAt: '2026-12-05T15:00:00Z', payload: '<ECF>2</ECF>', status: 'REJECTED' });
    // Never signed: there is nothing electronic to keep of it.
    await submission(organizationId, { number: null, createdAt: '2026-12-06T15:00:00Z', payload: null, status: 'ERROR' });
    // Two suppliers may use the same number.
    await received(organizationId, 'E310000000001', '131190316', '2026-12-07T15:00:00Z');
    await received(organizationId, 'E310000000001', '101010632', '2026-12-08T15:00:00Z');
    await db.admin.query(
      `INSERT INTO fiscal_document_events (id, organization_id, country_code, regime, kind, document_type, sequence_from, sequence_to, payload, status, created_at)
       VALUES ($1, $2, 'DO', 'ECF', 'NUMBER_RANGE_VOID', 'E31', 7, 9, '<ANECF/>', 'ACCEPTED', '2027-01-01T02:00:00Z')`,
      [await newId(db.admin), organizationId],
    );
    await submission(otherOrganizationId, { number: 'E310000000001', createdAt: '2026-12-05T15:00:00Z', payload: '<ECF>ajeno</ECF>' });
  });

  afterAll(async () => {
    rmSync(folder, { recursive: true, force: true });
    await deleteTestOrganizations(db.admin, otherOrganizationId);
    await dropTestOrganization(db.admin, organizationId);
  });

  it('says what there is to keep, month by month in the company’s own time, for how long and by which rule', () =>
    db.asTenant(organizationId, async () => {
      expect(await service.overview(organizationId)).toEqual({
        retentionYears: 10,
        legalBasis: expect.stringContaining('art. 50'),
        months: [
          // The declaration was made on 31 December at 10 p. m. in Santo Domingo.
          { month: '2026-12', issued: 1, received: 2, declared: 1 },
          { month: '2026-11', issued: 1, received: 0, declared: 0 },
        ],
      });
    }));

  it('hands over a year whole: each signed document as it was, its answers and its record', () =>
    db.asTenant(organizationId, async () => {
      const archive = await open('2026');
      expect(archive.fileName).toBe(`${rnc}_archivo-fiscal_2026.zip`);
      expect(archive.files).toEqual([
        'LEEME.txt',
        'SHA256SUMS.txt',
        'declaraciones/2026-12/E310000000007-E310000000009.registro.json',
        'declaraciones/2026-12/E310000000007-E310000000009.xml',
        'emitidos/2026-11/E310000000001.acuse.xml',
        'emitidos/2026-11/E310000000001.registro.json',
        'emitidos/2026-11/E310000000001.xml',
        'emitidos/2026-12/E310000000002.registro.json',
        'emitidos/2026-12/E310000000002.xml',
        'indice.csv',
        'recibidos/2026-12/101010632-E310000000001.acuse.xml',
        'recibidos/2026-12/101010632-E310000000001.registro.json',
        'recibidos/2026-12/101010632-E310000000001.xml',
        'recibidos/2026-12/131190316-E310000000001.acuse.xml',
        'recibidos/2026-12/131190316-E310000000001.registro.json',
        'recibidos/2026-12/131190316-E310000000001.xml',
      ]);
      expect(archive.text('emitidos/2026-11/E310000000001.xml')).toBe(SIGNED);
      expect(archive.text('emitidos/2026-11/E310000000001.acuse.xml')).toBe('<ARECF>firmado</ARECF>');
      const record = JSON.parse(archive.text('emitidos/2026-11/E310000000001.registro.json'));
      expect(record.submission).toMatchObject({ fiscal_number: 'E310000000001', status: 'ACCEPTED', tracking_id: 'TRACK-1', response: { estado: 'Aceptado' } });
      expect(record.submission).not.toHaveProperty('payload');
      expect(record.history).toEqual(expect.any(Array));
      expect(archive.text('LEEME.txt')).toContain(`Identificación fiscal: ${rnc}`);
    }));

  it('proves itself: every file is in SHA256SUMS.txt with its digest, and the index points at real files', () =>
    db.asTenant(organizationId, async () => {
      const archive = await open('2026');
      expect(execFileSync('sha256sum', ['-c', '--strict', 'SHA256SUMS.txt'], { cwd: archive.into, encoding: 'utf8' }).trim().split('\n')).toHaveLength(archive.files.length - 1);

      const [header, ...rows] = archive.text('indice.csv').replace('\uFEFF', '').trim().split('\r\n');
      expect(header.split(';').slice(0, 4)).toEqual(['Clase', 'Tipo de comprobante', 'Número', 'Fecha']);
      expect(rows).toHaveLength(5);
      for (const row of rows) expect(existsSync(join(archive.into, row.split(';')[12]))).toBe(true);
      expect(rows[0]).toContain('Emitido;E31;E310000000001;2026-11-30;101010632;Cliente, S.R.L.;DOP;118.00;Aceptado;TRACK-1;');
      expect(rows[2]).toContain('Recibido;E31;E310000000001;2026-12-07;131190316;Suplidora;;50.00;Recibido;');
    }));

  // Another company's archive, as that company's people download it: in its own unit of work, where the
  // zip is read through to its end (its entries are read from the database as it is written).
  it('lists them by date and number, with a till’s sale in the currency of the books', async () => {
    const company = await createTestOrganization(db.admin, 'QA-ARCHIVO-CAJA');
    await stateTestBooksCurrency(db.uow, company, 'DOP');
    for (const number of ['E320000000003', 'E320000000001', 'E320000000002']) {
      const [sale, sent] = [await newId(db.admin), await newId(db.admin)];
      await db.admin.query(
        `INSERT INTO pos_sales (id, organization_id, "terminalId", total, fiscal_number, fiscal_document_type, "createdAt") VALUES ($1, $2, 'T1', 59, $3, 'E32', '2026-12-05T15:00:00Z')`,
        [sale, company, number],
      );
      await db.admin.query(
        `INSERT INTO fiscal_submissions (id, organization_id, pos_sale_id, country_code, regime, fiscal_number, document_type, status, payload, sealed_at)
         VALUES ($1, $2, $3, 'DO', 'ECF', $4, 'E32', 'ACCEPTED', '<ECF/>', now())`,
        [sent, company, sale, number],
      );
    }
    const zip = await db.asTenant(company, async () => buffer((await service.download(company, '2026')).stream));
    const into = mkdtempSync(join(folder, 'pos-'));
    writeFileSync(join(into, 'a.zip'), zip);
    const index = execFileSync('python3', ['-I', '-c', 'import sys,zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("indice.csv"))', join(into, 'a.zip')], { encoding: 'utf8' });
    const rows = index.trim().split('\r\n').slice(1).map((row) => row.split(';'));
    expect(rows.map((row) => [row[2], row[6], row[7]])).toEqual([
      ['E320000000001', 'DOP', '59.00'],
      ['E320000000002', 'DOP', '59.00'],
      ['E320000000003', 'DOP', '59.00'],
    ]);
    await deleteTestOrganizations(db.admin, company);
  });

  it('gives one month alone, in the language of whoever asks, and never another company’s', () =>
    db.asTenant(organizationId, async () => {
      const archive = await open('2026-11', 'en');
      expect(archive.fileName).toBe(`${rnc}_fiscal-archive_2026-11.zip`);
      expect(archive.files).toContain('issued/2026-11/E310000000001.xml');
      expect(archive.files.some((path) => path.includes('2026-12'))).toBe(false);
      expect(archive.text('index.csv')).toContain('Issued,E31,E310000000001,2026-11-30,101010632,"Cliente, S.R.L."');
      const year = await open('2026');
      for (const path of year.files) expect(year.text(path)).not.toContain('ajeno');
    }));

  it('says a period has nothing, before starting a download', () =>
    db.asTenant(organizationId, async () => {
      await expect(service.download(organizationId, '2025')).rejects.toMatchObject({ messageKey: 'einvoicing.archive_empty_period', params: { period: '2025' } });
    }));

  afterAll(() => db?.close());
});
