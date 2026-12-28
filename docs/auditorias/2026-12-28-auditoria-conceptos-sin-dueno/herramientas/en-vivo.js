/**
 * Lo que comparten los guiones de esta carpeta: una sesión abierta de la empresa de prueba, la API con su permiso y la captura.
 */
const { chromium } = require('playwright');
const path = require('path');
const { randomUUID } = require('crypto');

const VISUAL = path.join(__dirname, '../../2026-12-21-auditoria-responsabilidades-modulos/herramientas/visual');
const { openAs } = require(path.join(VISUAL, 'sesion'));
const { go, mark, clear } = require(path.join(VISUAL, 'marcas'));
const { company, SHOTS } = require(path.join(VISUAL, 'comun'));

const OWNER = company.people.find((person) => person.email.startsWith('qa-docs33')).email;
const API = process.env.QA_API || 'http://localhost:3000/api/v1';
const ROJO = '#d92d20';
const VERDE = '#067647';
const only = process.argv.slice(2);
const list = (json) => (Array.isArray(json) ? json : (json?.items ?? json?.data ?? json?.rows ?? []));

/** Un paso con nombre: se puede pedir solo ese, y si falla lo dice y sigue con los demás. */
async function step(name, work) {
  if (only.length && !only.includes(name)) return;
  try {
    console.log(name, JSON.stringify(await work(), null, 1));
  } catch (error) {
    console.log(name, 'FALLÓ', String(error.message).split('\n').slice(0, 4).join(' ').slice(0, 700));
    process.exitCode = 1;
  }
}

async function enVivo(work) {
  const browser = await chromium.launch();
  const session = await openAs(browser, OWNER, { deviceScaleFactor: 2 });
  const { page } = session;
  const context = session.context ?? page.context();
  const call = async (method, url, data, more = {}) => {
    const token = (await context.cookies()).find((cookie) => /XSRF-TOKEN$/.test(cookie.name))?.value ?? '';
    const response = await context.request.fetch(API + url, {
      method,
      ...(data ? { data } : {}),
      ...more,
      headers: { 'x-xsrf-token': token, origin: 'http://localhost:4200', 'idempotency-key': randomUUID() },
    });
    const text = await response.text();
    if (response.status() >= 300) throw new Error(`${method} ${url} → ${response.status()} ${text.slice(0, 400)}`);
    try { return JSON.parse(text); } catch { return text; }
  };
  const shot = async (name, target = page, { toasts = false } = {}) => {
    await page.waitForTimeout(600);
    // Un aviso ajeno a lo que se enseña no debe taparlo.
    if (!toasts) await page.locator('.toast-item').evaluateAll((items) => items.forEach((item) => (item.style.visibility = 'hidden')));
    await target.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    await clear(page).catch(() => undefined);
  };
  const secret = (scope) => call('POST', '/auth/step-up', { scope, password: process.env.QA_PASSWORD });
  await work({ browser, session, page, context, step, shot, call, secret });
  await browser.close();
}

module.exports = { ROJO, VERDE, list, enVivo, openAs, go, mark, path, SHOTS };
