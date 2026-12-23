/**
 * Bloque 1 de las correcciones, comprobado en vivo: V-22, V-24, V-32, V-36 y V-37. Navegador real y datos QA-.
 *   QA_PASSWORD=… QA_PASSWORD_2=… node correcciones/bloque-1.js [v22 v24 v32 v36 v37 ajustes]
 * Las medidas de V-32 son las mismas de la auditoría (`shots-visual-4.js`, paso v32a). El borrador de factura que crea
 * lo borra al terminar, y ninguna acción delicada llega a confirmarse: las ventanas se cierran con Escape.
 */
const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('../sesion');
const { go } = require('../marcas');
const { company, empresas, DIR, SHOTS } = require('../comun');
const ids = require(path.join(DIR, 'seed/documentos.json')).ids;

const OWNER = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const API = 'http://localhost:3000/api/v1';
/** Twelve list screens of the menu, for the tab limit. */
const ROUTES = ['/contacts/suppliers', '/invoices', '/accounts-payable', '/purchasing/orders', '/purchasing/rfqs',
  '/purchasing/receipts', '/purchasing/requisitions', '/purchasing/agreements', '/purchasing/landed-costs',
  '/accounts-payable/payments', '/accounts-payable/debit-notes', '/contacts/customers'];
const only = process.argv.slice(2);
const squash = (text) => text.replace(/\s+/g, ' ').trim();
const dialog = (page) => page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).last();

async function step(name, work) {
  if (only.length && !only.includes(name)) return;
  try {
    console.log(name, JSON.stringify(await work()));
  } catch (error) {
    console.log(name, 'FALLÓ', String(error.message).split('\n').slice(0, 3).join(' ').slice(0, 400));
    process.exitCode = 1;
  }
}

async function call(context, method, url, data) {
  const token = (await context.cookies()).find((c) => /XSRF-TOKEN$/.test(c.name))?.value ?? '';
  const headers = { 'x-xsrf-token': token, origin: 'http://localhost:4200', 'idempotency-key': `qa-b1-${Date.now()}` };
  const response = await context.request.fetch(API + url, { method, data, headers });
  return { status: response.status(), json: await response.json().catch(() => null) };
}

const shot = async (page, name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

/** What the audit measured on the hand-made dialog: covered pixels, where the focus is, what still answers behind. */
const measureDialog = (page) =>
  page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].at(-1);
    const b = d.getBoundingClientRect();
    let tapado = 0;
    for (let x = b.left + 1; x < b.right; x += 2)
      if (!d.contains(document.elementFromPoint(x, b.top + b.height / 2))) tapado += 2;
    const onTop = (el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return el === hit || el.contains(hit);
    };
    const detras = [...document.querySelectorAll('button, a, input')].filter(
      (e) => !d.contains(e) && e.offsetParent && onTop(e),
    );
    return { ancho: Math.round(b.width), tapado, foco_dentro: d.contains(document.activeElement), siguen_activos: detras.length };
  });

(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, OWNER, { password: process.env.QA_PASSWORD, deviceScaleFactor: 2 });
  const { page, context } = s;

  await step('v32', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const lineItems = [{ productId: ids.product, description: 'QA-33 Línea', quantity: 1, unitPrice: 100 }];
    const made = await call(context, 'POST', '/invoices', {
      customerId: ids.customer, issueDate: today, dueDate: today, notes: 'QA-33 borrador de prueba', issue: false, lineItems,
    });
    const found = {};
    try {
      for (const width of [1500, 1280]) {
        await page.setViewportSize({ width, height: 860 });
        await go(s, `/invoices/${made.json.id}`);
        await page.locator('button').filter({ hasText: /^\s*Emitir\b/ }).filter({ visible: true }).first().click();
        await dialog(page).waitFor({ timeout: 8000 });
        await page.waitForTimeout(1500);
        found[width] = await measureDialog(page);
        if (width === 1280) await shot(page, 'c-v32-emitir-a-1280');
        for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
        found[width].foco_tras_25_tab = (await measureDialog(page)).foco_dentro;
        await page.keyboard.press('Escape');
        await page.waitForTimeout(400);
        found[width].cierra_con_escape = (await page.locator('[role="dialog"]').filter({ visible: true }).count()) === 0;
      }
    } finally {
      found.borrador_borrado = (await call(context, 'DELETE', `/invoices/${made.json.id}`)).status;
      await page.setViewportSize({ width: 1500, height: 900 });
    }
    return found;
  });

  await step('v24', async () => {
    await go(s, '#settings/users');
    const more = dialog(page).locator('tbody button[aria-haspopup]').filter({ visible: true }).last();
    await more.click();
    const menu = page.locator('[role="menu"]').filter({ visible: true }).last();
    await menu.waitFor({ timeout: 5000 });
    const box = await menu.boundingBox();
    await shot(page, 'c-v24-menu-de-usuarios');
    const options = (await menu.locator('[role="menuitem"]').allInnerTexts()).map(squash);
    await page.keyboard.press('Escape');
    return { fuera_por_la_derecha: Math.max(0, Math.round(box.x + box.width - 1500)), opciones: options };
  });

  await step('ajustes', async () => {
    const phone = await openAs(browser, OWNER, {
      password: process.env.QA_PASSWORD, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    });
    await go(phone, '#settings/users');
    const box = await dialog(phone.page).boundingBox();
    const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await shot(phone.page, 'c-v32-ajustes-en-telefono');
    await phone.context.close();
    return { caja: Object.values(box).map(Math.round), desborda: overflow };
  });

  await step('v22', async () => {
    const cut = (route) => (/api\/v1\/(customers|invoices)/.test(route.request().url()) ? route.abort('failed') : route.continue());
    await context.route('**/*', cut);
    try {
      await go(s, '/contacts/customers');
      await page.waitForTimeout(4500);
      const main = squash(await page.locator('main').first().innerText());
      await shot(page, 'c-v22-clientes-con-la-red-cortada');
      return { dice_que_no_hay: /No hay clientes|Aún no hay|Sin clientes/i.test(main), pantalla: main.slice(-330) };
    } finally {
      await context.unroute('**/*', cut);
    }
  });

  await step('v37', async () => {
    const t = await openAs(browser, empresas.Conta33.auxiliar, { password: process.env.QA_PASSWORD_2, deviceScaleFactor: 2 });
    await go(t, '/payroll/runs');
    await t.page.locator('table tbody tr').filter({ visible: true }).first().click();
    await dialog(t.page).waitFor({ timeout: 10000 });
    const text = squash(await dialog(t.page).innerText());
    await shot(t.page, 'c-v37-la-verificacion-dice-que-autorizas');
    await t.page.keyboard.press('Escape');
    await t.context.close();
    return { ventana: text };
  });

  await step('v36', async () => {
    const address = () => new URL(page.url()).pathname.replace(/^\/e\/[^/]+/, '');
    const names = async () => (await page.locator('.dv-tab').allInnerTexts()).map(squash);
    const notices = async () => squash((await page.locator('app-toast').allInnerTexts()).join(' | '));
    const active = async () => squash(await page.locator('.dv-active-group .dv-active-tab').first().innerText());
    /** Opens a screen to stay, through the router, as a link inside the app does. */
    const open = async (route) => {
      await page.evaluate((url) => {
        const state = { tabIntent: 'permanent' };
        history.pushState(state, '', url);
        dispatchEvent(new PopStateEvent('popstate', { state }));
      }, new URL(s.base).pathname + route);
      await page.waitForTimeout(900);
    };
    const tabMenu = async (tab, item) => {
      await tab.click({ button: 'right' });
      await page.locator('button, [role="menuitem"]').filter({ hasText: item }).filter({ visible: true }).first().click();
      await page.waitForTimeout(250);
    };
    /** The notices sit over the tab strip; a person closes them, and so does this. */
    const dismiss = async () => {
      for (const close of await page.locator('app-toast .toast-close').all()) await close.click().catch(() => {});
      await page.waitForTimeout(400);
    };
    const pinAll = async (item) => {
      for (const tab of await page.locator('.dv-tab').all()) {
        if (/Inicio/.test(await tab.innerText())) continue;
        await tab.scrollIntoViewIfNeeded();
        await tabMenu(tab, item).catch(() => page.keyboard.press('Escape'));
      }
    };
    const reset = async () => {
      await dismiss();
      await pinAll(/^\s*Desfijar/);
      await tabMenu(page.locator('.dv-tab').first(), 'Cerrar todas').catch(() => page.keyboard.press('Escape'));
      await dismiss();
    };
    const result = {};
    await go(s, '/overview');
    page.setDefaultTimeout(4000);
    await reset();

    // One form with something written: «Cerrar todas» must keep it, and say so.
    await open('/contacts/customers/new');
    await page.getByLabel(/^Nombre del cliente/).filter({ visible: true }).first().fill('QA-33 Cliente a medias');
    for (const route of ROUTES.slice(0, 3)) await open(route);
    await tabMenu(page.locator('.dv-tab').first(), 'Cerrar todas');
    result.cerrar_todas = { quedan: await names(), aviso: await notices(), activa: await active(), direccion: address() };
    await shot(page, 'c-v36-cerrar-todas-dice-cual-queda');

    // The thirteenth: the oldest unchanged one closes, and it can be brought back.
    await dismiss();
    for (const route of ROUTES.slice(0, 11)) await open(route);
    result.la_que_pasa_del_tope = { pestanas: (await names()).length, aviso: await notices(), activa: await active(), direccion: address() };
    await shot(page, 'c-v36-se-cerro-la-mas-antigua');

    // Every tab fixed: the next one does not open, and the address keeps naming what is on screen.
    await dismiss();
    await pinAll(/^\s*Fijar/);
    await page.locator('.dv-tab').last().click();
    const before = { activa: await active(), direccion: address() };
    await open(ROUTES[11]);
    result.no_cabe = { antes: before, pestanas: (await names()).length, activa: await active(), direccion: address(), aviso: await notices() };
    await shot(page, 'c-v36-no-cabe-y-la-direccion-no-cambia');
    await reset();
    return result;
  });

  await s.save();
  await browser.close();
})().catch((error) => {
  console.error('FALLÓ', String(error.message).slice(0, 300));
  process.exit(1);
});
