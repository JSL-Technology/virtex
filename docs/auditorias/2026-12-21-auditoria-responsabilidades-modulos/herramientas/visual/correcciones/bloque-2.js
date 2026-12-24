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
    const phone = await openAs(browser, OWNER, { ...own, own: true, viewport: { width: 390, height: 844 } });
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
      // Whoever may not open it is taken to a page of its own, outside the workspace.
      const refused = /\/unauthorized/.test(s.page.url());
      const text = refused ? '' : squash(await s.page.locator('main').first().innerText());
      found[who] = { areas, calidad_de_datos: refused ? 'no se abre' : text.slice(0, 160) };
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

    // Another browser, signed in on its own: the same account, and nothing of this one's storage.
    const other = await openAs(browser, OWNER, { ...own, own: true });
    const there = other.page;
    await there.goto(`${s.base}/reports/indicators`);
    await there.locator('.db-card').first().waitFor({ timeout: 15000 });
    await there.waitForTimeout(1500);
    result.en_otro_navegador = await cards(there);
    await shot(there, 'c-v17-otro-navegador');
    await other.context.close();

    await page.getByRole('button', { name: 'Organizar' }).filter({ visible: true }).click();
    const forgotten = saved();
    await page.getByRole('button', { name: 'Volver al original' }).filter({ visible: true }).click();
    result.vuelto_al_original = (await forgotten).status();
    result.rechazos = seen.refused;
    const phone = await openAs(browser, OWNER, { ...own, own: true, viewport: { width: 390, height: 844 } });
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
    const { modulos, ajustes } = readClientScreens(path.join(__dirname, '../../../../../..'));
    // Every screen with an address of its own: those of one record need the record, and those of a new one are for writing.
    const screens = [...new Set(modulos.flatMap((one) => one.rutas.map((route) => route.path)))].filter((one) => !/:/.test(one) && !/\/new$/.test(one));
    // Settings is a window over the screen, by fragment. A personal section is the person's own to change.
    const sections = ajustes.map((one) => ({ route: `#settings/${one.id}`, own: one.scope === 'personal' }));
    const queue = [...screens.map((route) => ({ route })), ...sections];
    const found = { pantallas: screens.length, secciones_de_ajustes: sections.length, abiertas: 0, sin_permiso_para_abrirla: [], rechazos: {}, ofrece_escribir: {}, sin_dibujar: [] };
    const WRITES = /^\s*(Nuev[oa]|Crear|Editar|Eliminar|Emitir|Aprobar|Anular|Guardar|Agregar|Añadir|Invitar|Importar|Conectar|Subir)\b/;
    const session = await openAs(browser, PEOPLE['solo-lectura'], member);
    // Three tabs of one browser: they share the session, as a person's do.
    await Promise.all([0, 1, 2].map(async (at) => {
      const s = at === 0 ? session : { ...session, page: await session.context.newPage() };
      if (at > 0) {
        await s.page.goto(`${s.base}/overview`);
        await s.page.waitForSelector('nav.rail', { timeout: 30000 });
      }
      const seen = await listen(s.page);
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { route, own: personal } = next;
        const settings = route.startsWith('#');
        seen.refused.length = 0;
        await visit(s, route);
        const place = s.page.locator(settings ? 'main.sm-content' : 'main').first();
        const drawn = await place.waitFor({ timeout: 8000 }).then(() => true, () => false);
        const refused = settings ? await s.page.locator('main.sm-content .sm-state').isVisible() : /\/unauthorized/.test(s.page.url());
        if (refused) found.sin_permiso_para_abrirla.push(route);
        else if (drawn) found.abiertas++;
        else found.sin_dibujar.push(route);
        if (seen.refused.length) found.rechazos[route] = [...new Set(seen.refused)];
        const writes = refused || personal ? [] : await place.locator('button:not([disabled]), a').filter({ visible: true, hasText: WRITES }).allInnerTexts();
        if (writes.length) found.ofrece_escribir[route] = writes.map(squash);
      }
      if (at === 0) {
        found.boton_de_crear = await s.page.locator('.quick-create-menu').count();
        for (const [name, route] of [['tickets-de-caja', '/sales/history'], ['datasheets', '/datasheets'], ['ajustes-fiscal', '#settings/fiscal'], ['ajustes-ia', '#settings/ai']]) {
          await visit(s, route);
          // The notice of the twelfth tab stands over the title of whatever comes next: wait for it to leave.
          await s.page.locator('.toast-item').first().waitFor({ state: 'hidden', timeout: 12000 }).catch(() => {});
          await shot(s.page, `c-v06-solo-lectura-${name}`);
          await s.page.keyboard.press('Escape');
        }
      }
    }));
    await session.save();
    await session.context.close();
    return found;
  });

  await browser.close();
})().catch((error) => {
  console.error('FALLÓ', String(error.message).slice(0, 300));
  process.exit(1);
});
