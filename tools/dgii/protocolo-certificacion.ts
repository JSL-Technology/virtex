/**
 * Protocolo de certificación e-CF ante la DGII (auditoría 2026-12-13, H-03).
 *
 * Lo ejecuta EL TITULAR del certificado, en su propio entorno (su equipo o su staging, con su base
 * de datos y su Redis), nunca en CI ni en un chat. Recorre con el código del producto —outbox,
 * adaptador, firma, transporte— los pasos que la DGII examina, y deja en OUT_DIR una evidencia
 * saneada: sin token, sin clave privada, sin contraseña.
 *
 * Solo TesteCF o CerteCF: se niega a correr contra producción.
 *
 *   DGII_ENVIRONMENT=TesteCF            # o CerteCF
 *   DGII_CERT_P12=/ruta/al/certificado.p12
 *   DGII_CERT_PASSWORD_FILE=/ruta/a/un/archivo-con-la-contraseña   # si falta, se pide por la terminal
 *   DGII_RNC=131xxxxxx                  # RNC del postulante; debe ser el del certificado
 *   DGII_ORGANIZATION_ID=<uuid>         # opcional: un inquilino existente; si falta se crea uno de prueba
 *   DGII_RANGES="E31:1-50,E32:1-50,E34:1-20"   # rangos autorizados por la DGII para el postulante
 *   DGII_VOID_RANGE="E31:45-50"         # opcional: tramo NO usado a anular (paso 14)
 *   OUT_DIR=/ruta/vacía/para/la/evidencia
 *   EXTERNAL_EFFECTS=fiscal_authority   # sin esto el producto no habla con ninguna autoridad
 *
 *   TS_NODE_TRANSPILE_ONLY=true TS_NODE_PROJECT=tools/verify/tsconfig.boot.json \
 *     npx ts-node -r tsconfig-paths/register tools/dgii/protocolo-certificacion.ts
 *
 * Cada paso termina en PASS, FAIL, BLOCKED (no se pudo intentar porque falló uno anterior), N/A (el
 * ambiente no lo ofrece; p. ej. consultatrackids en CerteCF) o MANUAL (lo hace una persona; se dice
 * cómo). Un PASS aquí es una respuesta real de la DGII registrada en la evidencia; nada se simula.
 * Que este protocolo pase NO es la certificación: la otorga la DGII en su portal.
 */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import axios from 'axios';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AppModule } from '../../apps/backend/api/src/app/app.module';
import { InvoicesService } from '../../apps/backend/api/src/app/invoices/invoices.service';
import { CustomersService } from '../../apps/backend/api/src/app/customers/customers.service';
import { LocalizationService } from '../../apps/backend/api/src/app/localization/services/localization.service';
import { OrganizationsService } from '../../apps/backend/api/src/app/organizations/organizations.service';
import { Product, ProductKind } from '../../apps/backend/api/src/app/inventory/entities/product.entity';
import { TaxTreatment } from '../../apps/backend/api/src/app/invoices/entities/invoice-line-item.entity';
import { FiscalRegimeSettingsService } from '../../apps/backend/api/src/app/einvoicing/services/fiscal-regime-settings.service';
import { SigningCertificateService } from '../../apps/backend/api/src/app/einvoicing/services/signing-certificate.service';
import { FiscalSubmissionService } from '../../apps/backend/api/src/app/einvoicing/services/fiscal-submission.service';
import { DgiiAuthService } from '../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-auth.service';
import { DgiiTransportService } from '../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-transport.service';
import { DgiiConfigService } from '../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-config.service';
import { UnusedNumbersService } from '../../apps/backend/api/src/app/einvoicing/services/unused-numbers.service';
import { EcfSignerService } from '../../apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';
import { DgiiRegimeAdapter } from '../../apps/backend/api/src/app/einvoicing/regimes/do/dgii.adapter';
import { asCompany } from '../verify/support/as-company';
import { externalEffectAllowed, ExternalEffect } from '../../apps/backend/api/src/app/config/external-effects';
import { grantProbeSubscription } from '../verify/support/probe-subscription';

type Outcome = 'PASS' | 'FAIL' | 'BLOCKED' | 'N/A' | 'MANUAL';
interface StepResult {
  n: number;
  title: string;
  outcome: Outcome;
  detail: string;
  evidence?: Record<string, unknown>;
}

const results: StepResult[] = [];
const http: Array<Record<string, unknown>> = [];
const env = process.env;
const OUT = env['OUT_DIR'] ?? '';
const ENVIRONMENT = (env['DGII_ENVIRONMENT'] ?? '').trim();

// ── Saneado ────────────────────────────────────────────────────────────────────────────────────

/** Never into the evidence: tokens, keys, passwords, PKCS#12. */
export function sanitize(value: unknown): unknown {
  if (typeof value === 'string') {
    return value
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer [REDACTADO]')
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[CLAVE PRIVADA REDACTADA]')
      .replace(/"(token|password|contrasena|pfx|privateKey[A-Za-z]*)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTADO]"');
  }
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) =>
        /^(token|password|contrasena|pfx|privateKey.*|authorization)$/i.test(k) ? [k, '[REDACTADO]'] : [k, sanitize(v)],
      ),
    );
  }
  return value;
}

const sha256 = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

function record(n: number, title: string, outcome: Outcome, detail: string, evidence?: Record<string, unknown>): StepResult {
  const step = { n, title, outcome, detail, evidence: evidence ? (sanitize(evidence) as Record<string, unknown>) : undefined };
  results.push(step);
  console.log(`${String(n).padStart(2)}. [${outcome}] ${title} — ${detail}`);
  return step;
}

async function readPassword(): Promise<string> {
  const file = env['DGII_CERT_PASSWORD_FILE'];
  if (file) return readFileSync(file, 'utf8').replace(/\r?\n$/, '');
  if (!process.stdin.isTTY) throw new Error('DGII_CERT_PASSWORD_FILE no está definido y no hay terminal para pedir la contraseña.');
  // Hidden input: the password is never echoed nor logged.
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput;
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (s.includes('Contraseña')) write.call(rl, s);
  };
  const answer = await new Promise<string>((resolve) => rl.question('Contraseña del certificado: ', resolve));
  rl.close();
  process.stdout.write('\n');
  return answer;
}

function ranges(): Array<{ type: string; from: number; to: number }> {
  const raw = env['DGII_RANGES'] ?? 'E31:1-50,E32:1-50,E34:1-20';
  return raw.split(',').map((part) => {
    const [type, span] = part.trim().split(':');
    const [from, to] = span.split('-').map(Number);
    return { type: type.toUpperCase(), from, to };
  });
}

function hookHttp(): void {
  const dgii = (url: unknown) => String(url ?? '').includes('dgii.gov.do');
  axios.interceptors.request.use((c) => {
    if (dgii(c.url)) (c as unknown as { _t0: number })._t0 = Date.now();
    return c;
  });
  const log = (config: { url?: string; method?: string; params?: unknown; _t0?: number } | undefined, status: unknown, data: unknown) => {
    if (!config || !dgii(config.url)) return;
    http.push({
      at: new Date().toISOString(),
      method: (config.method ?? 'get').toUpperCase(),
      url: String(config.url).replace(/\?.*/, ''),
      params: config.params ?? null,
      status,
      ms: config._t0 ? Date.now() - config._t0 : null,
      body: typeof data === 'string' ? data.slice(0, 2000) : data,
    });
  };
  axios.interceptors.response.use(
    (r) => (log(r.config as never, r.status, r.data), r),
    (e) => (log(e?.config, e?.response?.status ?? e?.code ?? 'error', e?.response?.data ?? e?.message), Promise.reject(e)),
  );
}

// ── Pasos ──────────────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  // 1. Preflight: ambiente, efectos externos, carpeta de salida.
  const problems: string[] = [];
  if (!['TesteCF', 'CerteCF'].includes(ENVIRONMENT)) problems.push(`DGII_ENVIRONMENT debe ser TesteCF o CerteCF (es «${ENVIRONMENT || 'vacío'}»); este protocolo nunca corre contra producción`);
  if (!OUT) problems.push('OUT_DIR no está definido');
  else if (existsSync(OUT) && readdirSync(OUT).length) problems.push(`OUT_DIR (${OUT}) no está vacío`);
  if (!env['DGII_CERT_P12'] || !existsSync(env['DGII_CERT_P12'])) problems.push('DGII_CERT_P12 no apunta a un archivo');
  if (!/^\d{9}$|^\d{11}$/.test(env['DGII_RNC'] ?? '')) problems.push('DGII_RNC no es un RNC (9 dígitos) ni una cédula (11)');
  if (!externalEffectAllowed(ExternalEffect.FiscalAuthority)) problems.push('EXTERNAL_EFFECTS no incluye fiscal_authority: el producto no hablará con la DGII');
  if (problems.length) {
    record(1, 'Verificación previa', 'FAIL', problems.join('; '));
    return finish();
  }
  mkdirSync(OUT, { recursive: true });
  // The product reads the environment of the tenant; pin it for this process too (dev-like only).
  env['EINVOICE_DO_ENVIRONMENT'] = ENVIRONMENT;
  record(1, 'Verificación previa', 'PASS', `ambiente ${ENVIRONMENT}, efectos fiscales habilitados, evidencia en ${OUT}`);
  hookHttp();

  const app = await NestFactory.create(AppModule, new FastifyAdapter(), { logger: ['error', 'warn'] });
  await app.init();
  try {
    await run(app);
  } finally {
    await app.close();
  }
  finish();
}

async function run(app: Awaited<ReturnType<typeof NestFactory.create>>): Promise<void> {
  const ds = app.get(DataSource);
  const get = <T>(type: new (...args: never[]) => T) => app.get(type as never, { strict: false }) as T;
  const invoices = get(InvoicesService);
  const customers = get(CustomersService);
  const localization = get(LocalizationService);
  const organizations = get(OrganizationsService);
  const settings = get(FiscalRegimeSettingsService);
  const certificates = get(SigningCertificateService);
  const submissions = get(FiscalSubmissionService);
  const auth = get(DgiiAuthService);
  const transport = get(DgiiTransportService);
  const config = get(DgiiConfigService);
  const unusedNumbers = get(UnusedNumbersService);
  const signer = get(EcfSignerService);
  const adapter = get(DgiiRegimeAdapter);
  // The active certificate as the adapter loads it to sign: active, not expired, decrypted in memory only.
  const loadCertificate = () => adapter.loadCertificate({ organizationId: orgId, manager: ds.manager } as never);
  const rnc = env['DGII_RNC'] as string;
  const stamp = Date.now();

  // 2. Inquilino del postulante.
  let orgId = env['DGII_ORGANIZATION_ID'] ?? '';
  try {
    if (!orgId) {
      const region = await localization.findRegionByCountryCode('DO');
      const [plan] = await ds.query(`SELECT id FROM "saas_plans" ORDER BY "monthly_price" DESC NULLS LAST LIMIT 1`);
      const org = await organizations.create({
        legalName: `Certificación e-CF ${rnc}`, taxId: rnc, country: 'DO', fiscalRegionId: region!.id,
        address: 'Dirección del postulante', city: 'Santo Domingo', state: '01', phone: '8095550100', email: `certificacion${stamp}@example.invalid`,
      } as never);
      await grantProbeSubscription(app, org.id, plan?.id);
      // Taxes, chart, books and payment terms: every owner's step, in a transaction of its own as the company.
      await organizations.provisionFiscalPackage(org);
      await organizations.update(org.id, { fiscalProfile: { tipoIngreso: '01' } } as never);
      orgId = org.id;
    }
    await ds.query(
      `INSERT INTO fiscal_regime_settings (organization_id, country_code, environment) VALUES ($1, 'DO', $2)
       ON CONFLICT (organization_id, country_code) DO UPDATE SET environment = $2`,
      [orgId, ENVIRONMENT === 'TesteCF' ? 'TEST' : 'CERTIFICATION'],
    );
    const expiry = `${new Date().getFullYear() + 1}-12-31`;
    for (const r of ranges()) await settings.registerRange(orgId, { documentType: r.type, startsAt: r.from, endsAt: r.to, validUntil: expiry } as never).catch(() => undefined);
    record(2, 'Inquilino del postulante y rangos e-NCF', 'PASS', `organización ${orgId}, ambiente ${ENVIRONMENT}, rangos ${ranges().map((r) => `${r.type}:${r.from}-${r.to}`).join(', ')}`);
  } catch (error) {
    record(2, 'Inquilino del postulante y rangos e-NCF', 'FAIL', (error as Error).message);
    return blockFrom(3);
  }

  // 3. Custodia del certificado: carga, cadena, vigencia, RNC (lo valida el producto al subirlo).
  let fingerprint = '';
  try {
    const pfx = readFileSync(env['DGII_CERT_P12'] as string);
    const password = await readPassword();
    fingerprint = sha256(pfx);
    await asCompany(app, orgId, () => certificates.upload(orgId, { pfx, password, alias: 'Certificación DGII' } as never));
    const [row] = await ds.query(
      `SELECT subject_common_name, issuer_common_name, serial_number, holder_tax_id, holder_kind, is_test, not_before, not_after
         FROM signing_certificates WHERE organization_id = $1 AND is_active ORDER BY not_after DESC LIMIT 1`,
      [orgId],
    ).catch(() => [{}]);
    const trustSkipped = env['SIGNING_ALLOW_TEST_CERTIFICATES'] === 'true';
    record(3, 'Custodia del certificado (cadena, vigencia, RNC, cifrado en reposo)', 'PASS',
      'aceptado por el producto; la clave queda cifrada en la base, nunca en la evidencia' +
        (trustSkipped ? '. ADVERTENCIA: SIGNING_ALLOW_TEST_CERTIFICATES=true, la cadena de confianza NO se verificó; no vale como evidencia de certificación' : ''), {
      trustChainVerified: !trustSkipped,
      pkcs12Sha256: fingerprint,
      ...row,
    });
  } catch (error) {
    record(3, 'Custodia del certificado (cadena, vigencia, RNC, cifrado en reposo)', 'FAIL', describe(error));
    return blockFrom(4);
  }

  // 4. Autenticación: semilla → firma → validarsemilla → token.
  try {
    const certificate = await loadCertificate();
    const token = await auth.getToken(orgId, certificate as never);
    record(4, 'Autenticación (semilla firmada, token)', 'PASS', `token obtenido (${token.length} caracteres; no se guarda)`);
  } catch (error) {
    record(4, 'Autenticación (semilla firmada, token)', 'FAIL', describe(error), { authorityMessages: (error as { authorityMessages?: unknown }).authorityMessages ?? null });
    return blockFrom(5);
  }

  // 5–9. Emisión: firma, XSD, envío, Track ID y resultado, por tipo.
  const productRepo = ds.getRepository(Product);
  const service = await productRepo.save(
    productRepo.create({ name: `Servicio certificación ${stamp}`, price: 1000, cost: 0, stock: 0, organizationId: orgId, kind: ProductKind.SERVICE, taxTreatment: TaxTreatment.TAXED, taxRate: 0.18, unitOfMeasure: 'UND' } as Partial<Product>),
  );
  const buyerRnc = env['DGII_BUYER_RNC'] ?? '101010632';
  const customer: { id: string } = await customers.create(
    { companyName: 'Comprador de prueba', email: `comprador${stamp}@example.invalid`, phone: '8095550101', taxId: buyerRnc, identityDocumentTypeCode: 'RNC', address: 'Calle 1', country: 'DO' } as never,
    orgId,
  );
  const today = new Date().toISOString().slice(0, 10);
  const issued: Record<string, { id: string; fiscalNumber: string }> = {};

  const emit = async (n: number, label: string, body: Record<string, unknown>, quantity: number) => {
    try {
      const invoice = await invoices.create({ ...body, issueDate: today, dueDate: today, currencyCode: 'DOP', lineItems: [{ productId: service.id, quantity }] } as never, orgId);
      const settled = await settle(app, ds, submissions, orgId, invoice.id);
      const payload: string | null = settled?.payload ?? null;
      if (payload) writeFileSync(join(OUT, `${invoice.fiscalNumber}.xml`), payload);
      const evidence = {
        eNcf: invoice.fiscalNumber,
        status: settled?.status,
        trackId: settled?.tracking_id,
        securityCode: settled?.document_key,
        verificationUrl: settled?.verification_url,
        payloadSha256: payload ? sha256(payload) : null,
        signatureVerifiesLocally: payload ? signer.verify(payload) : null,
        messages: settled?.messages,
      };
      const ok = settled && ['ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS'].includes(settled.status);
      record(n, label, ok ? 'PASS' : 'FAIL', `${invoice.fiscalNumber}: ${settled?.status ?? 'sin envío'}${settled?.tracking_id ? ` (Track ID ${settled.tracking_id})` : ''}`, evidence);
      if (ok) issued[label] = { id: invoice.id, fiscalNumber: invoice.fiscalNumber as string };
      return ok ? invoice : null;
    } catch (error) {
      record(n, label, 'FAIL', describe(error));
      return null;
    }
  };

  const e31 = await emit(5, 'E31 crédito fiscal: firma, XSD, envío, Track ID, resultado', { customerId: customer.id, fiscalDocumentType: 'E31' }, 2);
  await emit(6, 'E32 consumo < RD$250.000: resumen RFCE y consultarfce', { fiscalDocumentType: 'E32' }, 1);
  await emit(7, 'E32 consumo ≥ RD$250.000: e-CF completo a recepción', { fiscalDocumentType: 'E32' }, 260);
  if (e31) {
    try {
      const note = await invoices.createCreditNote({ invoiceId: e31.id, reason: 'Certificación: nota de crédito parcial', items: undefined } as never, orgId);
      const settled = await settle(app, ds, submissions, orgId, note.id);
      const ok = settled && ['ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS'].includes(settled.status);
      record(8, 'E34 nota de crédito que referencia el E31', ok ? 'PASS' : 'FAIL', `${note.fiscalNumber}: ${settled?.status ?? 'sin envío'}`, { trackId: settled?.tracking_id, messages: settled?.messages });
    } catch (error) {
      record(8, 'E34 nota de crédito que referencia el E31', 'FAIL', describe(error));
    }
  } else record(8, 'E34 nota de crédito que referencia el E31', 'BLOCKED', 'el E31 no fue aceptado');
  record(9, 'E33, E41, E43, E44, E45, E46, E47', 'MANUAL', 'emitirlos desde la aplicación con los datos del set de pruebas que entrega la DGII; cada uno queda en el historial del documento (GET /einvoicing/regime/submissions/:id/history)');

  // 10. Consulta de resultado por Track ID.
  const track = e31 ? (await ds.query(`SELECT tracking_id FROM fiscal_submissions WHERE invoice_id = $1`, [e31.id]))[0]?.tracking_id : null;
  if (track) {
    try {
      const token = await auth.getToken(orgId, (await loadCertificate()) as never);
      const status = await transport.queryStatus(orgId, token, track);
      record(10, 'consultaresultado por Track ID', status.estado ? 'PASS' : 'FAIL', `${track}: ${status.estado}`, { raw: status.raw });
    } catch (error) {
      record(10, 'consultaresultado por Track ID', 'FAIL', describe(error));
    }
  } else record(10, 'consultaresultado por Track ID', 'BLOCKED', 'no hay Track ID de un E31 aceptado');

  // 11. Idempotencia: consultatrackids por e-NCF.
  const endpoints = await config.endpointsFor(orgId);
  if (!endpoints.trackIds) {
    record(11, 'Idempotencia (consultatrackids por e-NCF)', 'N/A', `${ENVIRONMENT} no publica consultatrackids; un resultado incierto queda UNKNOWN para conciliación manual (docs/operacion/conciliacion-fiscal-unknown.md)`);
  } else if (e31) {
    try {
      const token = await auth.getToken(orgId, (await loadCertificate()) as never);
      const entries = await transport.queryTrackIds(orgId, token, rnc, e31.fiscalNumber as string);
      const found = (entries ?? []).some((entry) => entry.trackId === track);
      record(11, 'Idempotencia (consultatrackids por e-NCF)', found ? 'PASS' : 'FAIL', `${entries?.length ?? 0} entrada(s); ${found ? 'incluye' : 'NO incluye'} el Track ID del envío`, { entries });
    } catch (error) {
      record(11, 'Idempotencia (consultatrackids por e-NCF)', 'FAIL', describe(error));
    }
  } else record(11, 'Idempotencia (consultatrackids por e-NCF)', 'BLOCKED', 'el E31 no fue aceptado');

  // 12. QR / consulta timbre: la URL impresa resuelve en la DGII.
  const url = e31 ? (await ds.query(`SELECT verification_url FROM fiscal_submissions WHERE invoice_id = $1`, [e31.id]))[0]?.verification_url : null;
  if (url) {
    try {
      const r = await axios.get(url, { timeout: 30_000, validateStatus: () => true, maxRedirects: 5 });
      record(12, 'Código QR (consulta timbre)', r.status === 200 ? 'PASS' : 'FAIL', `HTTP ${r.status} en ${new URL(url).host}${new URL(url).pathname}`, { url });
    } catch (error) {
      record(12, 'Código QR (consulta timbre)', 'FAIL', describe(error));
    }
  } else record(12, 'Código QR (consulta timbre)', 'BLOCKED', 'no hay documento aceptado con URL de verificación');

  // 13. Aprobación comercial.
  record(13, 'Aprobación comercial (ACECF)', 'MANUAL', 'requiere un e-CF recibido de otro emisor (en CerteCF lo envía la DGII): responder desde Compras → Comprobantes recibidos; el envío queda en fiscal_document_events');

  // 14. Anulación de un tramo no usado (ANECF).
  const voidSpec = env['DGII_VOID_RANGE'];
  if (voidSpec) {
    try {
      const [type, span] = voidSpec.split(':');
      const [from, to] = span.split('-').map(Number);
      // The way the screen declares it: through the market's regime, which DGII answers in the Dominican Republic.
      const event = await asCompany(app, orgId, () => unusedNumbers.declareVoid(orgId, { type, from, to }));
      const ok = /ACCEPT|SENT/i.test(String(event.status));
      record(14, 'Anulación de un tramo de e-NCF no usado (ANECF)', ok ? 'PASS' : 'FAIL', `${voidSpec}: ${event.status}`, { event });
    } catch (error) {
      record(14, 'Anulación de un tramo de e-NCF no usado (ANECF)', 'FAIL', describe(error));
    }
  } else record(14, 'Anulación de un tramo de e-NCF no usado (ANECF)', 'MANUAL', 'definir DGII_VOID_RANGE con un tramo que NO se vaya a usar, p. ej. E31:45-50');

  // 15. Contingencia.
  record(15, 'Contingencia (DGII inalcanzable)', 'MANUAL', 'repetir con EXTERNAL_EFFECTS vacío: el documento queda CONTINGENCY, emitido y adeudado; al restaurarlo se transmite. Cubierto por tests automáticos (fiscal-submission-reconciliation.spec.ts)');
}

// 16. Evidencia.
function finish(): void {
  const summary = {
    protocolo: 'tools/dgii/protocolo-certificacion.ts',
    ambiente: ENVIRONMENT,
    ejecutado: new Date().toISOString(),
    advertencia: 'Esta evidencia la produce el producto con respuestas reales de la DGII. No es la certificación: la otorga la DGII.',
    pasos: results,
    resumen: Object.fromEntries(['PASS', 'FAIL', 'BLOCKED', 'N/A', 'MANUAL'].map((o) => [o, results.filter((r) => r.outcome === o).length])),
  };
  if (OUT && existsSync(OUT)) {
    writeFileSync(join(OUT, 'protocolo.json'), JSON.stringify(sanitize(summary), null, 2));
    writeFileSync(join(OUT, 'http-dgii.json'), JSON.stringify(sanitize(http), null, 2));
    const files = readdirSync(OUT).filter((f) => f !== 'SHA256SUMS.txt').sort();
    writeFileSync(join(OUT, 'SHA256SUMS.txt'), files.map((f) => `${sha256(readFileSync(join(OUT, f)))}  ${f}`).join('\n') + '\n');
    record(16, 'Evidencia saneada (protocolo.json, http-dgii.json, XML, SHA256SUMS.txt)', 'PASS', `${files.length} archivo(s) en ${OUT}`);
  } else {
    record(16, 'Evidencia saneada', 'FAIL', 'no hay carpeta de salida');
  }
  const failed = results.some((r) => r.outcome === 'FAIL');
  console.log(`\nResumen: ${JSON.stringify(summary.resumen)}`);
  process.exitCode = failed ? 1 : 0;
}

function blockFrom(n: number): void {
  for (let i = n; i <= 15; i += 1) record(i, '(paso dependiente)', 'BLOCKED', 'un paso anterior falló');
}

/** Process the document until the authority settles it, or two minutes pass. */
async function settle(app: Pick<INestApplicationContext, 'get'>, ds: DataSource, submissions: FiscalSubmissionService, orgId: string, invoiceId: string) {
  const deadline = Date.now() + 120_000;
  for (;;) {
    const [row] = await ds.query(
      `SELECT id, status, tracking_id, document_key, verification_url, payload, messages FROM fiscal_submissions WHERE invoice_id = $1`,
      [invoiceId],
    );
    if (row && ['ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS', 'REJECTED', 'NOT_CONFIGURED', 'UNKNOWN'].includes(row.status)) return row;
    if (Date.now() > deadline) return row ?? null;
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1 AND status IN ('PENDING','SENT','CONTINGENCY')`, [invoiceId]);
    await asCompany(app, orgId, () =>
      row?.status === 'SENT' ? submissions.poll(row.id, orgId) : submissions.process(invoiceId, orgId),
    ).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}

function describe(error: unknown): string {
  const e = error as { messageKey?: string; message?: string; authorityMessages?: string[] };
  return [e?.messageKey ?? e?.message ?? String(error), ...(e?.authorityMessages ?? [])].join(' · ');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(sanitize(String((error as Error)?.stack ?? error)));
    process.exit(1);
  });
}
