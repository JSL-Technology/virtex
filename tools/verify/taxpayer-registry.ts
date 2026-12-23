/**
 * The registry of taxpayers, whole, as production runs it (ADR-0034): over the real HTTP API, the
 * real queue, storage and PostgreSQL, with two platform operators and a company — and run as
 * `virtex_app`, the role production connects as, which cannot write a taxpayer by itself.
 *
 *  - The file an operator uploads is read and held; whoever sent it cannot let it through, and
 *    whoever can proves who they are first.
 *  - A registry that is only observed says nothing to a company; once it answers, it says whose a
 *    number is, withholds people's names, and accepts a number the authority lists despite its digit.
 *  - A company is told at once whom it records, and again when the next publication changes them.
 *  - Its own suspended number stops its electronic documents until somebody answers for sending them.
 *  - A till takes with it what it needs to answer with no server, once per version.
 *  - The next day's file takes force alone, and its counterparts change with it, or none do.
 *
 * It measures what a lookup and a load take. With `QA_REGISTRY_ROWS=800000` it is the size of the
 * published one. Every name is `QA-` and every number of a range nobody has; it refuses to run where
 * a registry that is not of these tests is in force, and it leaves its own only observed.
 *
 *     npm run verify:taxpayer-registry
 *     DB_USERNAME=virtex_app DB_PASSWORD=… npm run verify:taxpayer-registry
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DataSource } from 'typeorm';
import { MembershipFilter } from '@virtex/shared/membership-filter';
import type { OfflineTaxpayers, TaxpayerAnswer } from '@virtex/shared/types';
import { QaTaxpayer, qaCedula, qaCompanyRnc, qaRegistryFile, withWrongDigit } from '../../apps/backend/api/src/app/taxpayer-registry/testing/qa-registry';

const ROWS = Number(process.env['QA_REGISTRY_ROWS'] ?? 20_000);
/** What a lookup may take at its ninety-fifth percentile, over HTTP and with everything around it. */
const LOOKUP_P95_MS = 60;
const REASON = 'Revisada contra la publicación de la DGII (verificador)';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

function fileBody(bytes: Buffer): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----virtex-verify-${Date.now()}`;
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="RNC_CONTRIBUYENTES.zip"\r\nContent-Type: application/zip\r\n\r\n`;
  return {
    payload: Buffer.concat([Buffer.from(head), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

interface Version {
  id: number;
  status: string;
  rowCount: number | null;
  publishedOn: string;
}

async function main(): Promise<void> {
  // The uploaded files go to a folder of this run's own. Set before the application is loaded.
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virtex-verify-registry-'));
  process.env['STORAGE_LOCAL_DIR'] = storageDir;
  try {
    await verify();
  } finally {
    fs.rmSync(storageDir, { recursive: true, force: true });
  }
  console.log(failures.length ? `\n✗ ${failures.length} comprobación(es) fallaron` : '\n✓ el registro de contribuyentes se recibe, se revisa, rige y responde');
  process.exit(failures.length ? 1 : 0);
}

async function verify(): Promise<void> {
  const { bootApplication, qaCompanySession, QA_OWNER_PASSWORD } = require('./support/qa-company-session') as typeof import('./support/qa-company-session');
  const app = await bootApplication();
  const ds = app.get(DataSource);
  try {
    const [{ foreign }] = await ds.query(
      `SELECT EXISTS (SELECT 1 FROM taxpayer_registry_entries WHERE country_code = 'DO' AND legal_name NOT LIKE 'QA-%') AS foreign`,
    );
    if (foreign) throw new Error('Rige un padrón que no es de pruebas: este verificador no lo toca.');

    const platformRoles = ['Platform Operations'];
    const sender = await qaCompanySession(app, 'padron-carga', 'pro', 'DO', { platformRoles });
    const reviewer = await qaCompanySession(app, 'padron-revisa', 'pro', 'DO', { platformRoles, besideOthers: true });
    const company = await qaCompanySession(app, 'padron-empresa', 'pro', 'DO', { besideOthers: true });
    check('dos operadores de la plataforma y una empresa inician sesión', sender.signedIn && reviewer.signedIn && company.signedIn);

    const registry = '/api/v1/taxpayer-registries/DO';
    const keyOf = (response: { statusCode: number; body: string }) => `${response.statusCode} ${response.statusCode >= 400 ? (JSON.parse(response.body) as { messageKey?: string }).messageKey : ''}`.trim();
    const version = async (id: number) => (await sender.call('GET', `${registry}/versions/${id}`)).json<Version>();
    const settled = async (id: number): Promise<Version> => {
      const deadline = Date.now() + 60_000 + ROWS / 2;
      for (;;) {
        const now = await version(id);
        if (!['RECEIVED', 'READING', 'RELEASED'].includes(now.status) || Date.now() > deadline) return now;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    };
    const publish = async (taxpayers: readonly QaTaxpayer[]) => {
      const { payload, headers } = fileBody(qaRegistryFile(taxpayers, today));
      const startedAt = Date.now();
      const received = await sender.call('POST', `${registry}/versions`, payload, headers);
      if (received.statusCode !== 202) throw new Error(`El archivo no se recibió: ${received.statusCode} ${received.body.slice(0, 300)}`);
      const result = await settled(received.json<Version>().id);
      return { ...result, ms: Date.now() - startedAt };
    };
    const proveIdentity = (scope: string, by = reviewer) => by.call('POST', '/api/v1/auth/step-up', { scope, password: QA_OWNER_PASSWORD });
    const settings = async (change: object) => {
      await proveIdentity('decide_reference_data');
      return reviewer.call('PUT', `${registry}/settings`, change);
    };
    const ask = async (taxId: string) => (await company.call('GET', `/api/v1/taxpayers/DO/${taxId}`)).json<TaxpayerAnswer>();
    const [{ today }] = await ds.query(`SELECT to_char((now() AT TIME ZONE 'America/Santo_Domingo')::date, 'YYYY-MM-DD') AS today`);

    // ── Who is in it ────────────────────────────────────────────────────────────────────────
    const run = Date.now();
    const [{ taxId: own }] = await company.query<{ taxId: string }>(`SELECT tax_id AS "taxId" FROM organizations WHERE id = $1`, [company.organizationId]);
    const supplier: QaTaxpayer = { taxId: qaCompanyRnc(199_001), name: `QA-SUPLIDORA ${run} SRL` };
    const suspended: QaTaxpayer = { taxId: qaCompanyRnc(199_002), name: 'QA-CLIENTE SUSPENDIDO SRL', status: 'SUSPENDIDO' };
    const person: QaTaxpayer = { taxId: qaCedula(1), name: 'QA-PERSONA DE NOMBRE LARGO' };
    const despiteDigit: QaTaxpayer = { taxId: withWrongDigit(qaCompanyRnc(199_003)), name: 'QA-EMITIDA CON OTRO DIGITO SRL' };
    const named = [supplier, suspended, person, despiteDigit, { taxId: own, name: 'QA-LA PROPIA EMPRESA SRL' }];
    // Never as many as are in force: a file that changes this much is always held for a second person.
    const [previous] = await ds.query(`SELECT row_count AS "rows" FROM taxpayer_registry_versions WHERE country_code = 'DO' AND status = 'ACTIVE'`);
    const rows = previous && Math.abs(previous.rows - ROWS) < ROWS * 0.05 ? Math.round(ROWS * 0.9) : ROWS;
    const crowd = Array.from({ length: rows - named.length }, (_, n): QaTaxpayer => {
      // Two in three are companies while the range has numbers left for them.
      const isPerson = n % 3 === 0 || n >= 285_000;
      return { taxId: isPerson ? qaCedula(1_000 + n) : qaCompanyRnc(n - Math.ceil(n / 3)), name: isPerson ? `QA-PERSONA ${n}` : `QA-EMPRESA ${n} SRL`, activity: `QA-ACTIVIDAD ${n % 400}` };
    }).filter(({ taxId }) => !named.some((one) => one.taxId === taxId));
    const population = [...named, ...crowd];

    // ── A file is received, held, and let through by somebody else ────────────────────────────
    const outsider = await company.call('GET', registry);
    check('una empresa no llega a la operación del registro', outsider.statusCode === 403, keyOf(outsider));
    const first = await publish(population);
    check(`el archivo de ${population.length} contribuyentes se lee y queda retenido`, first.status === 'QUARANTINED' && first.rowCount === population.length, `${first.status}, ${first.ms} ms`);

    await proveIdentity('decide_reference_data', sender);
    const byTheSender = await sender.call('POST', `${registry}/versions/${first.id}/release`, { reason: REASON });
    check('quien lo envió no puede dejarlo pasar', keyOf(byTheSender) === '403 taxpayer_registry.second_person_needed', keyOf(byTheSender));
    const unproven = await reviewer.call('POST', `${registry}/versions/${first.id}/release`, { reason: REASON });
    check('quien puede, prueba antes quién es', unproven.statusCode === 401, keyOf(unproven));
    await proveIdentity('decide_reference_data');
    const releasedAt = Date.now();
    const released = await reviewer.call('POST', `${registry}/versions/${first.id}/release`, { reason: REASON });
    const inForce = await settled(first.id);
    check('otra persona lo deja pasar y rige', released.statusCode === 202 && inForce.status === 'ACTIVE', `${keyOf(released)} ${inForce.status}, ${Date.now() - releasedAt} ms`);

    // ── What it answers ─────────────────────────────────────────────────────────────────────
    await settings({ mode: 'OBSERVE' });
    check('en observación no responde a las empresas', (await ask(supplier.taxId)).outcome === 'UNAVAILABLE');
    check('ni una caja se lleva nada', (await company.call('GET', '/api/v1/pos/offline-taxpayers')).json<{ taxpayers: unknown }>().taxpayers === null);
    const activated = await settings({ mode: 'ACTIVE' });
    check('un operador lo pone a responder', activated.statusCode === 200, keyOf(activated));
    const [listed, withheld, unknown, invalid, odd] = await Promise.all([
      ask(supplier.taxId), ask(person.taxId), ask(qaCompanyRnc(199_004)), ask(withWrongDigit(supplier.taxId)), ask(despiteDigit.taxId),
    ]);
    check('dice de quién es un número, de cuándo lo sabe y quién lo publica', listed.taxpayer?.legalName === supplier.name && listed.source?.publishedOn === today && listed.source?.authority === 'DGII', JSON.stringify(listed).slice(0, 200));
    check('de una persona calla el nombre', withheld.outcome === 'REGISTERED' && withheld.taxpayer?.kind === 'INDIVIDUAL' && withheld.taxpayer.legalName === null);
    check('distingue el que no aparece del que no es válido', unknown.outcome === 'NOT_LISTED' && invalid.outcome === 'INVALID', `${unknown.outcome} ${invalid.outcome}`);
    check('acepta el que la DGII emitió con otro dígito', odd.outcome === 'REGISTERED', odd.outcome);

    // ── What a company is told ───────────────────────────────────────────────────────────────
    const customer = await company.call('POST', '/api/v1/customers', { companyName: 'QA-Cliente', country: 'DO', identityDocumentTypeCode: 'RNC', taxId: suspended.taxId });
    const notices = decodeURIComponent(String(customer.headers['virtex-notices'] ?? ''));
    check('al registrar un cliente suspendido se crea y se avisa', customer.statusCode === 201 && notices.includes('taxpayer_registry.notice.suspended'), `${keyOf(customer)} ${notices.slice(0, 120)}`);
    const recorded = await company.call('POST', '/api/v1/suppliers', { name: 'QA-Suplidora', country: 'DO', identityDocumentTypeCode: 'RNC', taxId: supplier.taxId });
    check('uno activo se registra sin aviso', recorded.statusCode === 201 && !recorded.headers['virtex-notices'], `${keyOf(recorded)} ${String(recorded.headers['virtex-notices'] ?? '')}`);

    // ── What a till takes with it ────────────────────────────────────────────────────────────
    const madeAt = Date.now();
    const taken = (await company.call('GET', '/api/v1/pos/offline-taxpayers')).json<{ taxpayers: OfflineTaxpayers | null }>().taxpayers;
    const made = Date.now() - madeAt;
    const active = MembershipFilter.read(Buffer.from(taken?.active ?? '', 'base64'));
    const despite = MembershipFilter.read(Buffer.from(taken?.despiteCheckDigit ?? '', 'base64'));
    check(
      'una caja se lleva a quién reconocer sin conexión, y ningún número',
      Boolean(active?.has(supplier.taxId) && active.has(own) && despite?.has(despiteDigit.taxId)) && !JSON.stringify(taken).includes(supplier.taxId),
      `${Math.round((taken?.active.length ?? 0) / 1024)} KB, hecha en ${made} ms`,
    );
    const again = (await company.call('GET', `/api/v1/pos/offline-taxpayers?have=${taken?.versionId}`)).json<{ current: boolean; taxpayers: unknown }>();
    check('y no se la vuelve a llevar mientras rija la misma', again.current && again.taxpayers === null);

    // ── The next publication ────────────────────────────────────────────────────────────────
    const second = await publish(population.map((one) => (one === supplier ? { ...supplier, status: 'DADO DE BAJA' } : one.taxId === own ? { ...one, status: 'SUSPENDIDO' } : one)));
    check('el archivo siguiente, con dos cambios, entra solo', second.status === 'ACTIVE', `${second.status}, ${second.ms} ms`);
    check('responde ya con el estado nuevo', (await ask(supplier.taxId)).taxpayer?.status === 'DEREGISTERED');
    const told = await until(async () => {
      const inbox = JSON.stringify((await company.call('GET', '/api/v1/notifications')).json());
      return inbox.includes('QA-Suplidora') && inbox.includes('/suppliers') ? inbox : null;
    });
    check('la empresa se entera del proveedor que cambió', told !== null);

    // ── A company's own number ───────────────────────────────────────────────────────────────
    type Standing = { stopped: boolean; status: string | null; overriddenUntil: string | null };
    const standing = async () => (await company.call('GET', '/api/v1/issuer-standing')).json<Standing>();
    const stopped = await standing();
    check('su propio número suspendido detiene el envío', stopped.stopped && stopped.status === 'SUSPENDED', JSON.stringify(stopped));
    const noProof = await company.call('POST', '/api/v1/issuer-standing/override', { reason: 'La suspensión se levantó ayer en la DGII' });
    check('responder por enviar pide probar quién es', noProof.statusCode === 401, keyOf(noProof));
    await proveIdentity('override_issuer_standing', company);
    await company.call('POST', '/api/v1/issuer-standing/override', { reason: 'La suspensión se levantó ayer en la DGII' });
    const answeredFor = await standing();
    check('y al responder con motivo vuelve a enviar, por un plazo', !answeredFor.stopped && answeredFor.overriddenUntil !== null, JSON.stringify(answeredFor));

    // ── Only the loader writes a taxpayer ─────────────────────────────────────────────────────
    const [{ user, superuser }] = await ds.query(`SELECT current_user AS user, rolsuper AS superuser FROM pg_roles WHERE rolname = current_user`);
    if (!superuser) {
      const refused = await ds.query(`UPDATE taxpayer_registry_entries SET status = 'ACTIVE' WHERE tax_id = $1`, [supplier.taxId]).then(() => false, (error: { code?: string }) => error.code === '42501');
      check(`${user} no puede cambiar un contribuyente por su cuenta`, refused);
    }

    // ── What it takes ───────────────────────────────────────────────────────────────────────
    // Straight to the service behind the route: the route's own limit is sixty a minute for each person.
    const { TaxpayerRegistry } = require('../../apps/backend/api/src/app/contracts/taxpayer-registry/taxpayer-registry.contract') as typeof import('../../apps/backend/api/src/app/contracts/taxpayer-registry/taxpayer-registry.contract');
    const service = app.get(TaxpayerRegistry, { strict: false });
    const times: number[] = [];
    for (let n = 0; n < 400; n++) {
      const startedAt = performance.now();
      await service.lookup('DO', crowd[(n * 7919) % crowd.length].taxId);
      times.push(performance.now() - startedAt);
    }
    times.sort((a, b) => a - b);
    const at = (share: number) => times[Math.floor(times.length * share)];
    check(`una consulta entre ${population.length} responde en menos de ${LOOKUP_P95_MS} ms (p95)`, at(0.95) < LOOKUP_P95_MS, `p50 ${at(0.5).toFixed(1)} ms, p95 ${at(0.95).toFixed(1)} ms, p99 ${at(0.99).toFixed(1)} ms`);

    // Left only observed: what other verifiers do in this database is none of its business.
    await settings({ mode: 'OBSERVE' });
  } finally {
    await app.close().catch(() => undefined);
  }
}

async function until<T>(read: () => Promise<T | null>, ms = 15_000): Promise<T | null> {
  for (const deadline = Date.now() + ms; Date.now() < deadline; ) {
    const value = await read();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return null;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
