/**
 * Bloque 2 de las correcciones, comprobado en vivo: V-21, V-12, V-11, V-17 y V-06. Navegador real y datos QA-.
 *   QA_PASSWORD=… QA_PASSWORD_2=… node correcciones/bloque-2.js [v21 v12 v11 v17 v06]
 * Las personas por rol las crea `personas-por-rol.mjs`. V-17 deja el tablero como estaba; V-06 solo lee.
 */
const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('../sesion');
const { go } = require('../marcas');
const { company, DIR, SHOTS } = require('../comun');

const OWNER = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const PEOPLE = require(path.join(DIR, 'seed/roles.json'));
const only = process.argv.slice(2);
const squash = (text) => text.replace(/\s+/g, ' ').trim();
const own = { password: process.env.QA_PASSWORD, deviceScaleFactor: 2 };
const member = { password: process.env.QA_PASSWORD_2, deviceScaleFactor: 2 };

async function step(name, work) {
  if (only.length && !only.includes(name)) return;
  try {
    console.log(name, JSON.stringify(await work(), null, 1));
  } catch (error) {
    console.log(name, 'FALLÓ', String(error.message).split('\n').slice(0, 3).join(' ').slice(0, 400));
    process.exitCode = 1;
  }
}

const shot = async (page, name, options = {}) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), ...options });
};

/** What the page asks the server from here on, and what it is refused. What was on its way before does not count. */
async function listen(page) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  const seen = { asked: [], refused: [] };
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith('/api/')) return;
    const what = `${response.request().method()} ${url.pathname.replace('/api/v1', '')}`;
    if (response.request().method() !== 'OPTIONS') seen.asked.push(what);
    if ([401, 403].includes(response.status())) seen.refused.push(`${what} ${response.status()}`);
  });
  return seen;
}

/** Goes to a screen through the router, as a link of the application does. */
async function visit(s, route) {
  await s.page.evaluate((url) => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, new URL(s.base).pathname + route);
  await s.page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  await s.page.waitForTimeout(500);
}

(async () => {
  const browser = await chromium.launch();

  await step('v21', () =>
    Promise.all(Object.entries(PEOPLE).map(async ([who, email]) => {
      const s = await openAs(browser, email, member);
      const seen = await listen(s.page);
      await go(s, '/overview');
      await shot(s.page, `c-v21-inicio-${who}`);
      const text = squash(await s.page.locator('main').first().innerText());
      const actions = (await s.page.locator('app-overview-page a, app-overview a').filter({ visible: true }).allInnerTexts()).map(squash).slice(0, 8);
      await s.save();
      await s.context.close();
      return { who, pide: [...new Set(seen.asked)].filter((one) => /overview|inbox|dashboard/.test(one)), rechazos: seen.refused, ofrece: actions, dice: text.slice(0, 260) };
    })));

  await step('v12', async () => {
    const s = await openAs(browser, OWNER, own);
    const seen = await listen(s.page);
    await go(s, '/overview');
    await shot(s.page, 'c-v12-inicio');
    const text = squash(await s.page.locator('main').first().innerText());
    const phone = await openAs(browser, OWNER, { ...own, viewport: { width: 390, height: 844 } });
    await go(phone, '/overview');
    await shot(phone.page, 'c-v12-inicio-telefono');
    const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await phone.context.close();
    await s.save();
    await s.context.close();
    const screen = seen.asked.filter((one) => /overview|inbox|dashboard/.test(one));
    return { llamadas_en_total: seen.asked.length, de_la_pantalla: screen, rechazos: seen.refused, nueva_factura: (text.match(/Nueva factura/g) ?? []).length, desborda_en_telefono: overflow };
  });

  await step('v11', async () => {
    const found = {};
    for (const [who, email, options] of [['miembro', PEOPLE.miembro, member], ['vendedor', PEOPLE.vendedor, member], ['administrador', OWNER, own]]) {
      const s = await openAs(browser, email, options);
      await go(s, '/overview');
      const areas = await s.page.locator('nav.rail button[title]').evaluateAll((all) => all.map((one) => one.getAttribute('title')));
      await go(s, '/reports/data-quality');
      const text = squash(await s.page.locator('main').first().innerText());
      found[who] = { areas, calidad_de_datos: /Acceso denegado|No tienes/i.test(text) ? 'no se abre' : text.slice(0, 160) };
      await shot(s.page, `c-v11-calidad-${who}`);
      await s.save();
      await s.context.close();
    }
    return found;
  });

  await step('v17', async () => {
    const s = await openAs(browser, OWNER, own);
    const { page } = s;
    const seen = await listen(page);
    const cards = async (where) => where.locator('.db-card').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')));
    const saved = () => page.waitForResponse((r) => r.url().includes('/me/preferences/') && r.request().method() !== 'GET', { timeout: 8000 });
    await go(s, '/reports/indicators');
    await page.waitForTimeout(1500);
    await shot(page, 'c-v17-indicadores');
    const result = { al_abrir: await cards(page), peticiones: [...new Set(seen.asked.filter((one) => /dashboard|preferences/.test(one)))] };

    await page.getByRole('button', { name: 'Organizar' }).filter({ visible: true }).click();
    await shot(page, 'c-v17-organizando');
    // With the keyboard, from the card's own menu: another way of drawing it.
    await page.locator('[data-adjust="budget-vs-actual"]').focus();
    await page.keyboard.press('Enter');
    await shot(page, 'c-v17-menu-de-una-tarjeta');
    await page.locator('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]').filter({ hasText: 'Quitar del tablero' }).filter({ visible: true }).click();
    // With the mouse, by its bar.
    const bar = page.locator('.db-card__handle').first();
    const box = await bar.boundingBox();
    const save = saved();
    await page.mouse.move(box.x + 20, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 40, { steps: 4 });
    await page.mouse.move(box.x + box.width * 2.4, box.y + 60, { steps: 12 });
    await page.mouse.up();
    result.guardado = (await save).status();
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: 'Listo' }).filter({ visible: true }).click();
    await page.waitForTimeout(900);
    result.tras_ordenarlo = await cards(page);
    await shot(page, 'c-v17-ordenado');

    // Another browser: the same account, and nothing of this one's storage.
    const cookies = (await s.context.storageState()).cookies;
    const other = await browser.newContext({ viewport: { width: 1500, height: 900 }, locale: 'es-DO', deviceScaleFactor: 2, storageState: { cookies, origins: [] } });
    const there = await other.newPage();
    await there.goto(`${s.base}/reports/indicators`);
    await there.locator('.db-card').first().waitFor({ timeout: 15000 });
    await there.waitForTimeout(1500);
    result.en_otro_navegador = await cards(there);
    await shot(there, 'c-v17-otro-navegador');
    await other.close();

    await page.getByRole('button', { name: 'Organizar' }).filter({ visible: true }).click();
    const forgotten = saved();
    await page.getByRole('button', { name: 'Volver al original' }).filter({ visible: true }).click();
    result.vuelto_al_original = (await forgotten).status();
    result.rechazos = seen.refused;
    const phone = await openAs(browser, OWNER, { ...own, viewport: { width: 390, height: 844 } });
    await go(phone, '/reports/indicators');
    await phone.page.waitForTimeout(1200);
    await shot(phone.page, 'c-v17-telefono');
    result.desborda_en_telefono = await phone.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await phone.context.close();
    await s.save();
    await s.context.close();
    return result;
  });

  await step('v06', async () => {
    const { readClientScreens } = await import('../../../../../../tools/verify/support/client-screens.mjs');
    const all = readClientScreens(path.join(__dirname, '../../../../../..'));
    const routes = [...new Set((all.screens ?? all).filter((one) => !/:/.test(one.route) && !/\/new$/.test(one.route) && one.menu !== false).map((one) => one.route))];
    const found = { pantallas: routes.length, rechazos: {}, ofrece_escribir: {} };
    const queue = [...routes];
    await Promise.all([0, 1, 2].map(async (at) => {
      const s = await openAs(browser, PEOPLE['solo-lectura'], member);
      const seen = await listen(s.page);
      for (let route = queue.shift(); route; route = queue.shift()) {
        seen.refused.length = 0;
        await visit(s, route);
        if (seen.refused.length) found.rechazos[route] = [...new Set(seen.refused)];
        const writes = await s.page.locator('.dv-active-group button, .dv-active-group a').filter({ visible: true, hasText: /^\s*(Nuev[oa]|Crear|Editar|Eliminar|Emitir|Aprobar|Anular|Guardar|Agregar|Añadir)\b/ }).allInnerTexts();
        if (writes.length) found.ofrece_escribir[route] = writes.map(squash);
      }
      if (at === 0) await s.save();
      await s.context.close();
    }));
    return found;
  });

  await browser.close();
})().catch((error) => {
  console.error('FALLÓ', String(error.message).slice(0, 300));
  process.exit(1);
});
