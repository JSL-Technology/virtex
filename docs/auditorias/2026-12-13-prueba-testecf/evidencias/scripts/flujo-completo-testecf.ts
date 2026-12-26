/**
 * Prueba real de punta a punta contra TesteCF (auditoría 2026-12-13): factura → outbox →
 * adaptador DGII → servicios de TesteCF, con el certificado de prueba autofirmado de la sonda.
 *
 * Usa los soportes de `tools/verify/` (`./support/...`) y sus rutas relativas, así que se ejecuta
 * copiándolo allí, desde la raíz del repositorio, con la base de datos y Redis de CI levantados:
 *
 *   cp <esta carpeta>/flujo-completo-testecf.ts tools/verify/_testecf-e2e.ts
 *   OUT_DIR=/tmp/salida EXTERNAL_EFFECTS=fiscal_authority EINVOICE_DO_ENVIRONMENT=TesteCF \
 *     TS_NODE_TRANSPILE_ONLY=true TS_NODE_PROJECT=tools/verify/tsconfig.boot.json \
 *     npx ts-node -r tsconfig-paths/register tools/verify/_testecf-e2e.ts
 *
 * Con el certificado de prueba autofirmado la DGII rechaza la autenticación; con un certificado
 * acreditado y un RNC postulante, sustituir `makeTestCertificate` por el .p12 real.
 */
import 'reflect-metadata';
process.env['SIGNING_ALLOW_TEST_CERTIFICATES'] = 'true';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import axios from 'axios';
import { AppModule } from '../../apps/backend/api/src/app/app.module';
import { InvoicesService } from '../../apps/backend/api/src/app/invoices/invoices.service';
import { CustomersService } from '../../apps/backend/api/src/app/customers/customers.service';
import { LocalizationService } from '../../apps/backend/api/src/app/localization/services/localization.service';
import { OrganizationsService } from '../../apps/backend/api/src/app/organizations/organizations.service';
import { Product, ProductKind } from '../../apps/backend/api/src/app/inventory/entities/product.entity';
import { FiscalRegimeSettingsService } from '../../apps/backend/api/src/app/einvoicing/services/fiscal-regime-settings.service';
import { TaxTreatment } from '../../apps/backend/api/src/app/invoices/entities/invoice-line-item.entity';
import { SigningCertificateService } from '../../apps/backend/api/src/app/einvoicing/services/signing-certificate.service';
import { FiscalSubmissionService } from '../../apps/backend/api/src/app/einvoicing/services/fiscal-submission.service';
import { runAsTenantJob } from '../../apps/backend/api/src/app/shared/tenancy/tenant-job';
import { makeTestCertificate } from './support/test-certificate';
import { grantProbeSubscription } from './support/probe-subscription';

function dominicanRnc(prefix: string): string {
  const weights = [7, 9, 8, 6, 5, 4, 3, 2];
  const base = prefix.padStart(8, '0').slice(0, 8);
  const sum = base.split('').reduce((acc, d, i) => acc + Number(d) * weights[i], 0);
  const r = sum % 11;
  return `${base}${r === 0 ? 2 : r === 1 ? 1 : 11 - r}`;
}

let httpCalls: string[] = [];
axios.interceptors.request.use((c) => { if (String(c.url).includes('dgii.gov.do')) httpCalls.push(`${(c.method ?? 'get').toUpperCase()} ${String(c.url).replace(/\?.*/, '')}`); return c; });
axios.interceptors.response.use(
  (r) => { if (String(r.config.url).includes('dgii.gov.do')) httpCalls.push(`  ← HTTP ${r.status}`); return r; },
  (e) => { if (String(e?.config?.url).includes('dgii.gov.do')) httpCalls.push(`  ← HTTP ${e?.response?.status ?? e?.code} ${JSON.stringify(e?.response?.data ?? '').slice(0, 160)}`); return Promise.reject(e); },
);

async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule, new FastifyAdapter(), { logger: ['error', 'warn'] });
  await app.init();
  const ds = app.get(DataSource);
  const invoices = app.get(InvoicesService);
  const fiscalRanges = app.get(FiscalRegimeSettingsService, { strict: false });
  const customers = app.get(CustomersService, { strict: false });
  const localization = app.get(LocalizationService, { strict: false });
  const organizations = app.get(OrganizationsService, { strict: false });
  const certificates = app.get(SigningCertificateService, { strict: false });
  const submissions = app.get(FiscalSubmissionService, { strict: false });
  const stamp = Date.now();
  const region = await localization.findRegionByCountryCode('DO');
  const [plan] = await ds.query(`SELECT id FROM "saas_plans" ORDER BY "monthly_price" DESC NULLS LAST LIMIT 1`);
  const org = await organizations.create({
    legalName: `Sonda TesteCF ${stamp}`, taxId: dominicanRnc(String(13100000 + (stamp % 800000))), country: 'DO',
    fiscalRegionId: region!.id, address: 'Av. Winston Churchill 1099', city: 'Santo Domingo Este', state: '32',
    phone: '8095550100', email: `sonda${stamp}@example.com`,
  });
  await grantProbeSubscription(app, org.id, plan?.id);
  await localization.applyFiscalPackage(org, ds.manager);
  const orgId = org.id;
  await organizations.update(orgId, { fiscalProfile: { tipoIngreso: '01' } } as never);
  const expiry = `${new Date().getFullYear() + 1}-12-31`;
  await fiscalRanges.registerRange(orgId, { documentType: 'E31', startsAt: 1, endsAt: 100, validUntil: expiry });
  await fiscalRanges.registerRange(orgId, { documentType: 'E32', startsAt: 1, endsAt: 100, validUntil: expiry });
  const certificate = makeTestCertificate('SONDA TESTECF', 30, org.taxId as string);
  await runAsTenantJob(ds, orgId, () => certificates.upload(orgId, { pfx: certificate.pfx, password: certificate.password, alias: 'Sonda' }));
  const ctx = await invoices.invoicingContext(orgId);
  console.log(`Inquilino ${org.taxId} listo=${ctx.ready} faltan=${ctx.missing.join(',')}`);

  const productRepo = ds.getRepository(Product);
  const service = await productRepo.save(productRepo.create({
    name: `Servicio ${stamp}`, price: 500, cost: 0, stock: 0, organizationId: orgId,
    kind: ProductKind.SERVICE, taxTreatment: TaxTreatment.TAXED, taxRate: 0.18, unitOfMeasure: 'HR',
  } as Partial<Product>));
  const customer: { id: string } = await customers.create({
    companyName: 'Cliente Crédito Fiscal', email: `cliente${stamp}@example.com`, phone: '8095550101',
    taxId: dominicanRnc(String(10100000 + (stamp % 700000))), identityDocumentTypeCode: 'RNC', address: 'Calle 1', country: 'DO',
  } as never, orgId);
  const today = new Date().toISOString().split('T')[0];

  const show = async (label: string, invoiceId: string) => {
    const [row] = await ds.query(`SELECT * FROM fiscal_submissions WHERE invoice_id = $1`, [invoiceId]);
    const keep = Object.fromEntries(Object.entries(row ?? {}).filter(([k, v]) => v !== null && !/payload|xml|signed/i.test(k)));
    console.log(`\n=== ${label}\n${JSON.stringify(keep, null, 1)}`);
    console.log('Llamadas HTTP a la DGII:\n' + (httpCalls.length ? httpCalls.join('\n') : '(ninguna)'));
    httpCalls = [];
  };

  for (const [label, body] of [
    ['E31 crédito fiscal', { customerId: customer.id, fiscalDocumentType: 'E31' }],
    ['E32 consumo < RD$250.000 (RFCE)', { fiscalDocumentType: 'E32' }],
  ] as const) {
    httpCalls = [];
    const issued = await invoices.create({ ...body, issueDate: today, dueDate: today, currencyCode: 'DOP', lineItems: [{ productId: service.id, quantity: 2 }] } as never, orgId);
    console.log(`\n### ${label}: ${issued.fiscalNumber} estado=${issued.status}`);
    await new Promise((r) => setTimeout(r, 3000));
    await show(`${label} — tras emitir (intento inmediato)`, issued.id);
    const again = await runAsTenantJob(ds, orgId, () => submissions.process(issued.id, orgId)).catch((e: Error) => `ERROR ${e.message}`);
    console.log(`process() de nuevo → ${typeof again === 'string' ? again : (again as any)?.status}`);
    await show(`${label} — tras reprocesar`, issued.id);
  }
  // Reanudar la suspensión (lo que hace una persona desde Configuración fiscal) y reprocesar el E32.
  const e32 = (await ds.query(`SELECT invoice_id FROM fiscal_submissions WHERE organization_id = $1 AND document_type = 'E32'`, [orgId]))[0].invoice_id;
  const resumed = await runAsTenantJob(ds, orgId, () => submissions.resumeAuthority(orgId, 'DO'));
  console.log(`\nresumeAuthority → ${resumed} documentos reencolados`);
  const r2 = await runAsTenantJob(ds, orgId, () => submissions.process(e32, orgId)).catch((e: Error) => `ERROR ${e.message}`);
  console.log(`process(E32) tras reanudar → ${typeof r2 === 'string' ? r2 : (r2 as any)?.status}`);
  await show('E32 — tras reanudar y reprocesar', e32);
  const { writeFileSync } = await import('fs');
  for (const row of await ds.query(`SELECT document_type, payload FROM fiscal_submissions WHERE organization_id = $1 AND payload IS NOT NULL`, [orgId])) {
    writeFileSync(`${process.env['OUT_DIR']}/payload-${row.document_type}.xml`, row.payload);
    console.log(`payload ${row.document_type} guardado (${row.payload.length} bytes)`);
  }
  await app.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
