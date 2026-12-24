/**
 * A QA company with what a till needs to sell: one taxed product in stock, ranges of E32 and E34 authorised
 * for the run and a certificate to sign them with. The certificate is self-signed and made on the spot: the
 * API accepts it only in a development or test process that opts in.
 *
 * Importing this file points every DGII endpoint at a closed local port: nothing leaves the machine, and
 * each transmission fails at once as "authority not contacted".
 */
process.env.THROTTLE_LIMIT ??= '1000000';
process.env.SIGNING_ALLOW_TEST_CERTIFICATES = 'true';
for (const key of ['BASE_URL', 'CONSUMO_BASE_URL', 'SEED_URL', 'VALIDATE_SEED_URL', 'RECEPTION_URL', 'STATUS_URL', 'TRACKIDS_URL', 'APPROVAL_URL', 'DIRECTORY_URL']) {
  process.env[`EINVOICE_DO_${key}`] = 'http://127.0.0.1:9';
}

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { FiscalRegimeSettingsService } from '../../../apps/backend/api/src/app/einvoicing/services/fiscal-regime-settings.service';
import { SigningCertificateService } from '../../../apps/backend/api/src/app/einvoicing/services/signing-certificate.service';
import { OrganizationsService } from '../../../apps/backend/api/src/app/organizations/organizations.service';
import { runAsTenantJob } from '../../../apps/backend/api/src/app/shared/tenancy/tenant-job';
import { qaCompanySession, type QaCompanySession, type QaCompanySessionOptions } from './qa-company-session';
import { makeTestCertificate } from './test-certificate';

/** A sale of one unit, for the till that rings it. */
export interface SaleRequest {
  terminalId: string;
  items: Array<{ productId: string; productName: string; price: number; quantity: number }>;
  subtotal: number;
  tax: number;
  total: number;
  payments: Array<{ method: string; amount: number }>;
}

export interface SellingCompany {
  company: QaCompanySession;
  productId: string;
  saleAt(terminalId: string): SaleRequest;
}

export async function sellingCompany(app: NestFastifyApplication, label: string, stock: number, options: QaCompanySessionOptions = {}): Promise<SellingCompany> {
  const company = await qaCompanySession(app, label, 'pro', 'DO', options);
  const product = await company.call('POST', '/api/v1/inventory', { name: 'Producto de carga', sku: `LOAD-${Date.now()}`, price: 100, cost: 40, stock, taxTreatment: 'TAXED' });
  if (product.statusCode !== 201) throw new Error(`No product: ${product.statusCode} ${product.body.slice(0, 300)}`);
  const productId = product.json<{ id: string }>().id;

  // The TipoIngresos every receipt declares is the company's own answer: «01», operating income.
  await app.get(OrganizationsService, { strict: false }).update(company.organizationId, { fiscalProfile: { tipoIngreso: '01' } } as never);
  // Without an authorised range the till hands plain tickets, and nothing fiscal is measured or proven.
  for (const documentType of ['E32', 'E34']) {
    await runAsTenantJob(app.get(DataSource), company.organizationId, () =>
      app
        .get(FiscalRegimeSettingsService, { strict: false })
        .registerRange(company.organizationId, { documentType, startsAt: 1, endsAt: stock + 100, validUntil: `${new Date().getFullYear() + 1}-12-31` }),
    );
  }
  const [{ tax_id: taxId }] = await company.query<{ tax_id: string }>(`SELECT tax_id FROM organizations WHERE id = $1`, [company.organizationId]);
  const certificate = makeTestCertificate('SONDA CARGA', 30, taxId);
  await runAsTenantJob(app.get(DataSource), company.organizationId, () =>
    app.get(SigningCertificateService, { strict: false }).upload(company.organizationId, { pfx: certificate.pfx, password: certificate.password, alias: 'Carga' }),
  );

  const catalog = await company.call('GET', '/api/v1/pos/catalog');
  const items = catalog.json<{ items?: Array<{ id: string; taxRate?: number }> } | Array<{ id: string; taxRate?: number }>>();
  const listed = (Array.isArray(items) ? items : (items.items ?? [])).find((p) => p.id === productId);
  const tax = Math.round(100 * Number(listed?.taxRate ?? 0.18) * 100) / 100;
  const total = 100 + tax;
  return {
    company,
    productId,
    saleAt: (terminalId) => ({ terminalId, items: [{ productId, productName: 'Producto de carga', price: 100, quantity: 1 }], subtotal: 100, tax, total, payments: [{ method: 'cash', amount: total }] }),
  };
}
