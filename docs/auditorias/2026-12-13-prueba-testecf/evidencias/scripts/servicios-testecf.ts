/*
 * Prueba real contra TesteCF con los servicios del producto (DgiiAuthService, DgiiTransportService),
 * sin base de datos. Desde la raíz del repositorio:
 *
 *   SONDA_DIR=<carpeta con key.pem, cert.pem, E31.xml, RFCE.xml> OUT_DIR=/tmp/salida NODE_PATH=node_modules \
 *     TS_NODE_PROJECT=apps/backend/api/tsconfig.app.json \
 *     npx ts-node -r tsconfig-paths/register --transpile-only <esta carpeta>/servicios-testecf.ts TesteCF
 *
 * key.pem/cert.pem: el certificado autofirmado de la auditoría
 * (../../2026-12-13-auditoria-integral-RD-d191d34d/evidencias/); E31.xml/RFCE.xml: los XML firmados de allí.
 */
import { readFileSync, writeFileSync } from 'fs';
import axios from 'axios';
import FormData from 'form-data';
import { DgiiAuthService } from '../../../../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-auth.service';
import { DgiiTransportService } from '../../../../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-transport.service';
import { EcfSignerService } from '../../../../../apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';
import { resolveDgiiEndpoints } from '../../../../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-endpoints';
import { dgiiMessages, isCredentialRefusal } from '../../../../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-error-message';
import { DGII_HTTPS_AGENT } from '../../../../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-http';

const S = process.env['SONDA_DIR'] ?? '.'; // carpeta con key.pem, cert.pem, E31.xml y RFCE.xml
const OUT = process.env['OUT_DIR'] ?? '.';
const cert = { privateKeyPem: readFileSync(`${S}/key.pem`, 'utf8'), certificatePem: readFileSync(`${S}/cert.pem`, 'utf8') } as any;
const env = (process.argv[2] ?? 'TesteCF') as any;
const endpoints = resolveDgiiEndpoints(env);
const config: any = { environmentFor: async () => env, endpointsFor: async () => endpoints, transmissionEndpointsFor: async () => endpoints, httpTimeoutMs: 30000 };
const mem = new Map<string, any>();
const cache: any = { get: async (k: string) => mem.get(k), set: async (k: string, v: any) => void mem.set(k, v), del: async (k: string) => void mem.delete(k) };
const atomic: any = { claimOnce: async () => true, reset: async () => undefined };
const crypto: any = { encrypt: (s: string) => s, decrypt: (s: string) => s };
const signer = new EcfSignerService();
const auth = new DgiiAuthService(config, signer, cache, atomic, crypto);
const transport = new DgiiTransportService(config, auth);
const ORG = '00000000-0000-0000-0000-0000000000aa';
const log: string[] = [];
const say = (s: string) => { console.log(s); log.push(s); };
const describe = (e: any) => `${e?.constructor?.name}: ${e?.message}${e?.messages ? ' | messages=' + JSON.stringify(e.messages) : ''}${e?.getResponse ? ' | response=' + JSON.stringify(e.getResponse()) : ''}`;

async function raw() {
  say('## 1. Respuesta CRUDA de validarsemilla a una semilla firmada con certificado no acreditado');
  const t0 = Date.now();
  const { data: seed } = await axios.get(endpoints.seed, { httpsAgent: DGII_HTTPS_AGENT, responseType: 'text' });
  writeFileSync(`${OUT}/semilla.xml`, seed);
  const signed = signer.sign(seed, cert, 'SemillaModel');
  writeFileSync(`${OUT}/semilla-firmada.xml`, signed);
  say(`semilla obtenida (${Date.now() - t0} ms), firmada; verify local=${signer.verify(signed)}`);
  const form = new FormData();
  form.append('xml', Buffer.from(signed, 'utf8'), { filename: 'semilla.xml', contentType: 'application/xml' });
  try {
    const r = await axios.post(endpoints.validateSeed, form, { httpsAgent: DGII_HTTPS_AGENT, headers: { ...form.getHeaders(), Accept: 'application/json' }, validateStatus: () => true });
    say(`HTTP ${r.status} content-type=${r.headers['content-type']}`);
    say(`cuerpo=${JSON.stringify(r.data).slice(0, 800)}`);
    const m = dgiiMessages(r.data);
    say(`dgiiMessages=${JSON.stringify(m)} isCredentialRefusal=${isCredentialRefusal(m)}`);
  } catch (e: any) { say('ERROR ' + e.message); }
}

async function product() {
  say('\n## 2. DgiiAuthService.getToken (código del producto, de punta a punta)');
  let first: any; const t0 = Date.now();
  try { const tok = await auth.getToken(ORG, cert); say('TOKEN OBTENIDO (inesperado): ' + tok.slice(0, 12)); }
  catch (e: any) { first = e; say(`rechazo en ${Date.now() - t0} ms -> ${describe(e)}`); }
  say('\n## 3. Segundo intento: ¿se responde de memoria sin volver a la DGII? (F-02)');
  let calls = 0; const i = axios.interceptors.request.use((c) => { calls++; return c; });
  const t1 = Date.now();
  try { await auth.getToken(ORG, cert); } catch (e: any) { say(`segundo rechazo en ${Date.now() - t1} ms, peticiones HTTP=${calls} -> ${e?.constructor?.name}; misma clase=${e?.constructor === first?.constructor}`); }
  axios.interceptors.request.eject(i);
}

async function transportCalls() {
  say('\n## 4. DgiiTransportService con un token que la DGII no reconoce');
  const T = 'token-invalido';
  const xml = readFileSync(`${S}/E31.xml`, 'utf8');
  const rfce = readFileSync(`${S}/RFCE.xml`, 'utf8');
  let invalidated = 0; const orig = auth.invalidate.bind(auth); (auth as any).invalidate = async (o: string) => { invalidated++; return orig(o); };
  const cases: [string, () => Promise<unknown>][] = [
    ['sendEcf', () => transport.sendEcf(ORG, T, xml, '130000001', 'E310000012345')],
    ['queryStatus', () => transport.queryStatus(ORG, T, '00000000-0000-0000-0000-000000000000')],
    ['queryTrackIds', () => transport.queryTrackIds(ORG, T, '130000001', 'E310000012345')],
    ['queryEcfValidity', () => transport.queryEcfValidity(ORG, T, { rncEmisor: '130000001', eNcf: 'E310000012345' })],
    ['sendConsumoSummary', () => (transport as any).sendConsumoSummary(ORG, T, rfce, '130000001', 'E320000000999')],
    ['queryConsumoSummary', () => (transport as any).queryConsumoSummary(ORG, T, '130000001', 'E320000000999', 'AbC123')],
    ['sendCommercialApproval', () => transport.sendCommercialApproval(ORG, T, xml, '130000001', 'E310000012345')],
    ['voidSequenceRange', () => transport.voidSequenceRange(ORG, T, xml)],
  ];
  for (const [n, f] of cases) {
    const before = invalidated; const t = Date.now();
    try { const r = await f(); say(`${n}: RESOLVIÓ (${Date.now() - t} ms) ${JSON.stringify(r).slice(0, 300)}`); }
    catch (e: any) { say(`${n}: ${describe(e)} (${Date.now() - t} ms) invalidate()=${invalidated - before}`); }
  }
}

(async () => {
  say(`Ambiente ${env} — ${new Date().toISOString()}`);
  await raw(); await product(); await transportCalls();
  writeFileSync(`${OUT}/resultado-${env}.txt`, log.join('\n') + '\n');
})();
