/**
 * Bloque 3 de las correcciones, comprobado en vivo: V-34 (los avisos dicen qué son) y V-31 (ninguna acción con
 * consecuencias se ejecuta sin avisar). Navegador real y datos QA-.
 *   QA_PASSWORD=… node correcciones/bloque-3.js [destinos avisos agotados remedio deshacer pregunta]
 *   PAYMENT_PROVIDER=simulated QA_PASSWORD=… node correcciones/bloque-3.js pago    (el servidor, con el mismo proveedor;
 *   SOLO_IDA=1 deja el plan nuevo)
 * Crea un producto agotado, un borrador de factura y una solicitud de compra QA-, y los borra al terminar. No emite nada.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { openAs } = require('../sesion');
const { go, mark, clear, GREEN } = require('../marcas');
const { company, SHOTS } = require('../comun');

const OWNER = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const API = process.env.QA_API || 'http://localhost:3000/api/v1';
const only = process.argv.slice(2);
const squash = (text) => text.replace(/\s+/g, ' ').trim();
const list = (json) => (Array.isArray(json) ? json : (json?.items ?? json?.data ?? json?.rows ?? []));

async function step(name, work) {
  if (only.length && !only.includes(name)) return;
  try {
    console.log(name, JSON.stringify(await work(), null, 1));
  } catch (error) {
    console.log(name, 'FALLÓ', String(error.message).split('\n').slice(0, 3).join(' ').slice(0, 400));
    process.exitCode = 1;
  }
}

const shot = async (page, name) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

async function call(context, method, url, data) {
  const token = (await context.cookies()).find((c) => /XSRF-TOKEN$/.test(c.name))?.value ?? '';
  const res = await context.request.fetch(API + url, { method, data, headers: { 'x-xsrf-token': token, origin: 'http://localhost:4200', 'idempotency-key': randomUUID() } });
  const json = await res.json().catch(() => null);
  if (method !== 'GET' && res.status() >= 300) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json).slice(0, 260)}`);
  return json;
}

/** Goes to an address the way a link of the application does. */
async function visit(s, address) {
  await s.page.evaluate((url) => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, new URL(s.base).pathname + address);
  await s.page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  await s.page.waitForTimeout(250);
}
const where = (s) => s.page.url().replace(s.base, '');
const title = (page) => page.locator('main h1, main h2').filter({ visible: true }).first().innerText({ timeout: 4000 }).then(squash, () => null);
const toast = (page) => page.locator('.toast-item').first();
const dialog = (page) => page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).last();

/** The shared catalogue, as the server and the client read it. */
function catalogue() {
  const ts = require('typescript');
  const file = path.join(__dirname, '../../../../../../libs/shared/types/src/lib/contracts/destinations.contract.ts');
  const module = { exports: {} };
  new Function('exports', 'module', ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: 1 } }).outputText)(module.exports, module);
  return module.exports.DESTINATIONS;
}

/** Where a record of each kind is read from, to open the real one when the company has any. */
const RECORDS = {
  invoice: '/invoices', collect_invoice: '/invoices', quote: '/sales/quotes', customer: '/customers', supplier: '/suppliers', product: '/inventory',
  purchase_requisition: '/procurement/requisitions', purchase_order: '/procurement/orders', vendor_bill: '/accounts-payable', pay_vendor_bill: '/accounts-payable',
  payment_batch: '/accounts-payable/payments', stock_transfer: '/inventory/transfers', journal_entry: '/journal-entries', payroll_run: '/payroll/runs', period_close: '/accounting/periods',
};

(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, OWNER, { password: process.env.QA_PASSWORD, deviceScaleFactor: 2 });
  const { page, context } = s;

  await step('destinos', async () => {
    const found = { destinos: 0, abren_con_su_registro: [], abren_la_pantalla_sin_registro_en_esta_empresa: [], pantallas: 0, ajustes: 0, no_abren: [] };
    const ids = {};
    for (const [type, url] of Object.entries(RECORDS)) ids[type] = list(await call(context, 'GET', url))[0]?.id;
    for (const [type, address] of Object.entries(catalogue())) {
      const id = type === 'budget_variance' ? new Date().toISOString().slice(0, 7) : (ids[type] ?? randomUUID());
      const target = address.replaceAll(':id', id);
      found.destinos++;
      // From the home page every time: what opens has to have been opened by this address.
      await visit(s, '/overview');
      await visit(s, target.startsWith('#') ? `/overview${target}` : target);
      const lost = await page.getByText(/página no encontrada|esa sección no existe/i).filter({ visible: true }).count();
      const refused = /\/unauthorized/.test(page.url());
      const settings = target.startsWith('#');
      const arrived = settings ? await page.locator('main.sm-content').isVisible() : where(s).split(/[?#]/)[0] === target.split('?')[0];
      if (lost || refused || !arrived) found.no_abren.push({ type, target: target.replace(id, ':id'), llegó: where(s) });
      else if (settings) found.ajustes++;
      else if (!address.includes(':id')) found.pantallas++;
      else (ids[type] ? found.abren_con_su_registro : found.abren_la_pantalla_sin_registro_en_esta_empresa).push(type);
      if (settings) await page.keyboard.press('Escape');
    }
    return found;
  });

  await step('avisos', async () => {
    await go(s, '/overview');
    const bell = page.locator('.notification-menu > button').first();
    await bell.click();
    await shot(page, 'c-v34-avisos');
    const opened = [];
    const many = await page.locator('.notification-item').count();
    for (let at = 0; at < many; at++) {
      if (!(await page.locator('.notification-item').first().isVisible())) await bell.click();
      const notice = page.locator('.notification-item').nth(at);
      const said = squash(await notice.innerText());
      await notice.click();
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(400);
      opened.push({ aviso: said.slice(0, 70), abre: where(s).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ':id'), pantalla: await title(page) });
    }
    return opened;
  });

  await step('agotados', async () => {
    const made = [];
    try {
      for (const [name, reorderLevel, stock] of [['QA-34 Azúcar 5 lb', 20, 0], ['QA-34 Arroz selecto 10 lb', 10, 0]])
        made.push((await call(context, 'POST', '/inventory', { name, sku: `QA-34-${made.length}`, price: 100, cost: 60, stock, reorderLevel, kind: 'GOOD' })).id);
      // «Existencias» is already open, with everything: the link has to filter the window that is there.
      await go(s, '/inventory/stock');
      const before = await page.locator('main tbody tr').filter({ visible: true }).count();
      await visit(s, '/reports/indicators');
      const alert = page.locator('.pn__row--critical a.pn__name').first();
      await alert.waitFor({ timeout: 12000 });
      await alert.scrollIntoViewIfNeeded();
      await mark(alert, 'Dice cuántos se agotaron, y es un enlace', GREEN);
      await shot(page, 'c-v34-agotados-aviso');
      const said = squash(await alert.innerText());
      await clear(page);
      await alert.click();
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(500);
      const filter = page.locator('#stock-level').filter({ visible: true });
      await mark(filter, 'Llega ya filtrada: solo lo agotado', GREEN, 'abajo');
      await shot(page, 'c-v34-agotados-lista');
      await clear(page);
      return {
        aviso: said, abre: where(s), filas_sin_filtro: before,
        filtro: await filter.evaluate((select) => select.selectedOptions[0].textContent.trim()),
        cuenta: squash(await page.locator('.ls__count').filter({ visible: true }).first().innerText()),
        filas: (await page.locator('main tbody tr').filter({ visible: true }).allInnerTexts()).map(squash),
        ventanas_de_existencias: await page.locator('.dv-default-tab, .dv-tab').filter({ hasText: 'Existencias' }).count(),
      };
    } finally {
      for (const id of made) await call(context, 'DELETE', `/inventory/${id}`);
    }
  });

  /** A draft invoice of the company, and whatever else a step needs, gone when it ends. */
  async function draftInvoice(work) {
    const [customer] = list(await call(context, 'GET', '/customers'));
    const [product] = list(await call(context, 'GET', '/inventory'));
    const today = new Date().toISOString().slice(0, 10);
    const { id } = await call(context, 'POST', '/invoices', {
      customerId: customer.id, issueDate: today, dueDate: today, notes: 'QA-34 borrador de prueba', issue: false,
      lineItems: [{ productId: product.id, description: 'QA-34 Línea', quantity: 1, unitPrice: 100 }],
    });
    try {
      return await work(id);
    } finally {
      await call(context, 'DELETE', `/invoices/${id}`).catch((error) => console.log('   el borrador no se pudo borrar:', error.message.slice(0, 120)));
    }
  }

  await step('remedio', () =>
    draftInvoice(async (id) => {
      const issued = [];
      await page.route(/\/api\/v1\/invoices\/[^/]+\/issue(\?|$)/, (route) => (issued.push(route.request().url()), route.abort()));
      await go(s, `/invoices/${id}`);
      await page.locator('button').filter({ hasText: /^\s*Emitir\b/, visible: true }).first().click();
      await page.waitForTimeout(1800);
      const window = dialog(page);
      const says = squash(await window.innerText());
      const remedy = window.locator('.tp__remedy').first();
      const offered = await remedy.count();
      if (offered) await mark(remedy, 'Lleva a donde se resuelve', GREEN, 'derecha');
      await shot(page, 'c-v31-emitir-explica');
      await clear(page);
      let opens = null;
      if (offered) {
        await remedy.click();
        await page.waitForTimeout(1200);
        opens = { dirección: where(s).replace(id, ':id'), sección: await page.locator('main.sm-content h1, main.sm-content h2').first().innerText().catch(() => null) };
        await shot(page, 'c-v34-remedio-abre');
        await page.keyboard.press('Escape');
      } else await window.getByRole('button', { name: /Volver|Cancelar/ }).first().click();
      await page.waitForTimeout(400);
      // The form asked nothing: one press of «Emitir factura» issued it. The company of the tests has no tax id, so the
      // browser is told it is ready; the call that issues is cut here, and it never gets that far.
      await page.route(/\/api\/v1\/invoices\/context(\?|$)/, async (route) => {
        const answer = await route.fetch();
        await route.fulfill({ response: answer, json: { ...(await answer.json()), ready: true, blockers: [] } });
      });
      await go(s, `/invoices/${id}/edit`);
      await page.waitForTimeout(1500);
      await page.locator('button').filter({ hasText: /Emitir factura/, visible: true }).first().click();
      await page.waitForTimeout(2000);
      const form = squash(await dialog(page).innerText().catch(() => 'ninguna ventana'));
      await shot(page, 'c-v31-formulario-explica');
      await page.keyboard.press('Escape');
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      return { ventana: says.slice(0, 420), remedio: opens, desde_el_formulario: form.slice(0, 300), llamadas_que_emiten: issued.length };
    }));

  await step('deshacer', async () => {
    const [product] = list(await call(context, 'GET', '/inventory'));
    const { id, number } = await call(context, 'POST', '/procurement/requisitions', { notes: 'QA-34 Reposición', lines: [{ productId: product.id, description: product.name, quantity: 2, estimatedUnitPrice: 250 }] });
    const status = async () => (await call(context, 'GET', `/procurement/requisitions/${id}`)).status;
    try {
      await go(s, `/purchasing/requisitions/${id}/edit`);
      await page.locator('button').filter({ hasText: /Enviar a aprobación/, visible: true }).first().click();
      await toast(page).waitFor({ timeout: 8000 });
      const said = squash(await toast(page).innerText());
      const sent = await status();
      await mark(toast(page).getByRole('button', { name: 'Deshacer' }), 'Se hace al momento, y se puede deshacer', GREEN, 'derecha');
      await shot(page, 'c-v31-deshacer');
      await clear(page);
      await toast(page).getByRole('button', { name: 'Deshacer' }).click();
      await page.waitForTimeout(1500);
      await shot(page, 'c-v31-deshecho');
      return { solicitud: number, dice: said, estado_tras_enviar: sent, estado_tras_deshacer: await status() };
    } finally {
      await call(context, 'DELETE', `/procurement/requisitions/${id}`).catch((error) => console.log('   la solicitud no se pudo borrar:', error.message.slice(0, 120)));
    }
  });

  await step('pregunta', async () => {
    const { id } = await call(context, 'POST', '/customers', { companyName: 'QA-34 Colmado de paso', country: 'DO' });
    const deleted = [];
    page.on('request', (r) => r.method() === 'DELETE' && deleted.push(new URL(r.url()).pathname.replace('/api/v1', '').replace(id, ':id')));
    try {
      await go(s, '/contacts/customers');
      const row = page.locator('main tbody tr', { hasText: 'QA-34 Colmado de paso' }).first();
      await row.getByRole('button', { name: /Eliminar/ }).first().click();
      const window = dialog(page);
      const says = squash(await window.innerText());
      const focus = await page.evaluate(() => document.activeElement?.textContent?.trim());
      await shot(page, 'c-v31-pregunta');
      await window.getByRole('button', { name: 'Volver' }).click();
      await page.waitForTimeout(600);
      return { ventana: says, el_teclado_empieza_en: focus, tras_volver_sigue: await row.isVisible(), llamadas_que_borran: deleted.length };
    } finally {
      await call(context, 'DELETE', `/customers/${id}`);
    }
  });

  // Compra un plan de verdad para la aplicación y de mentira para el dinero, y vuelve al que tenía. Solo con el simulador.
  if (only.includes('pago') && process.env.PAYMENT_PROVIDER === 'simulated')
    await step('pago', async () => {
      const banner = page.locator('.billing-banner');
      const current = async () => squash(await page.locator('.plan-card--current').first().innerText()).match(/Starter|Professional|Enterprise/)[0];
      const billing = async () => {
        await go(s, '/overview');
        await visit(s, '/overview#settings/billing');
        await page.locator('.plan-card--current').first().waitFor({ timeout: 15000 });
      };
      const buy = async (plan) => {
        const said = [];
        const watching = setInterval(() => banner.innerText({ timeout: 200 }).then((t) => said.at(-1) !== squash(t) && said.push(squash(t)), () => {}), 60);
        await page.locator('.plan-card', { hasText: plan }).first().click();
        await page.locator('.btn-checkout').click();
        const password = page.locator('input[type="password"]').filter({ visible: true }).last();
        await password.fill(process.env.QA_PASSWORD, { timeout: 8000 });
        await password.press('Enter');
        await page.waitForResponse((r) => /checkout\/confirm|subscription\/reconcile/.test(r.url()) && r.request().method() === 'POST', { timeout: 30000 });
        await page.locator('.billing-banner--success, .billing-banner--warning').first().waitFor({ timeout: 8000 });
        await page.waitForTimeout(300);
        clearInterval(watching);
        return { dice: said, plan: await current(), queda: where(s) };
      };
      await billing();
      const before = await current();
      const other = before === 'Enterprise' ? 'Professional' : 'Enterprise';
      const bought = await buy(other);
      await shot(page, 'c-v34-pago-confirmado');
      if (process.env.SOLO_IDA) return { antes: before, compra: bought };
      await billing();
      return { antes: before, compra: bought, vuelta: await buy(before) };
    });

  await s.save();
  await browser.close();
})().catch((error) => {
  console.error('FALLÓ', String(error.message).slice(0, 300));
  process.exit(1);
});
