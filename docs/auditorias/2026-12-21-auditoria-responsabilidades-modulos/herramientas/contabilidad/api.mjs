/**
 * Cliente mínimo de la API HTTP real para las pruebas de Contabilidad. Guarda la sesión de cada persona QA
 * (el inicio de sesión tiene límite de intentos) en la carpeta de trabajo, nunca en el repositorio.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
/** Datos, sesiones y capturas viven fuera del repositorio. */
export const DIR = path.join(
  process.env.AUDITORIA_DIR ?? path.join(os.tmpdir(), 'auditoria-33'),
  'contabilidad',
);
const API = 'http://localhost:3000/api/v1';
export const empresas = JSON.parse(
  fs.readFileSync(`${DIR}/datos/empresas.json`, 'utf8'),
);
let n = 0;
export async function persona(company, who, headersFijos = {}) {
  const email = empresas[company][who];
  const password = who === 'owner' ? 'QaVerificador!2026' : 'QaMiembro!2026';
  const file = path.join(DIR, 'sesiones', `api-${company}-${who}.json`);
  let jar = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : {};
  const keep = (res) => {
    let changed = false;
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (value === '') delete jar[name];
      else jar[name] = value;
      changed = true;
    }
    if (changed) fs.writeFileSync(file, JSON.stringify(jar), { mode: 0o600 });
  };
  async function raw(method, url, body, extra = {}) {
    const form = body instanceof FormData;
    const headers = {
      cookie: Object.entries(jar)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
      'x-xsrf-token': jar['XSRF-TOKEN'] ?? jar['__Host-XSRF-TOKEN'] ?? '',
      origin: 'http://localhost:4200',
      ...headersFijos,
      ...extra,
    };
    if (method !== 'GET')
      headers['idempotency-key'] ??= `qa-conta-${Date.now()}-${n++}`;
    if (body !== undefined && !form)
      headers['content-type'] = 'application/json';
    const res = await fetch(API + url, {
      method,
      headers,
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    keep(res);
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* no es JSON */
    }
    return {
      status: res.status,
      json,
      text,
      ok: res.status < 300,
      key: json?.messageKey ?? null,
    };
  }
  const login = async () => {
    jar = {};
    const r = await raw('POST', '/auth/login', { email, password });
    if (!r.ok) throw new Error(`login ${company}/${who} → HTTP ${r.status}`);
  };
  const probe = Object.keys(jar).length
    ? await raw('GET', '/auth/session')
    : { json: null };
  if (probe.json?.authenticated !== true) await login();
  return {
    email,
    call: raw,
    get: (u, h) => raw('GET', u, undefined, h),
    post: (u, b, h) => raw('POST', u, b, h),
    patch: (u, b, h) => raw('PATCH', u, b, h),
    del: (u, h) => raw('DELETE', u, undefined, h),
    login,
  };
}
export const lista = (j) =>
  Array.isArray(j) ? j : (j?.items ?? j?.data ?? j?.rows ?? j?.entries ?? []);
export const planas = (nodes) =>
  nodes.flatMap((a) => [a, ...planas(a.children ?? [])]);
export const paso = (label, r, detail = '') => {
  console.log(
    `${r.ok ? 'ok ' : 'NO '} ${label} → HTTP ${r.status}${r.ok ? '' : ' ' + (r.key ?? r.text.slice(0, 260))}${detail ? ' · ' + detail : ''}`,
  );
  return r.json;
};
export const datos = (name, value) => {
  const f = `${DIR}/datos/${name}.json`;
  if (value === undefined)
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  fs.writeFileSync(f, JSON.stringify(value, null, 1));
  return value;
};
