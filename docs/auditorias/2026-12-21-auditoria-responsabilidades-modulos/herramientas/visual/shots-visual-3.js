/**
 * Auditoría visual #33 — tercera tanda: flujos y funciones. Navegador real, empresa QA-DOCS33, datos QA-.
 *   QA_PASSWORD=… node shots-visual-3.js <pasos…>
 * v28 crea una factura de proveedor en borrador con fecha de enero, cierra enero, lo reabre y anula la factura:
 * deja la empresa QA como estaba (más el rastro de auditoría, que no se borra).
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const {
  RED,
  GREEN,
  AMBER,
  mark,
  clear,
  go,
  action,
  button,
  toast,
} = require('./marcas');
const V = require('./comun').DIR;
const SHOTS = path.join(V, 'shots');
const company = require('./comun').company;
const ids = JSON.parse(
  fs.readFileSync(path.join(V, 'seed/documentos.json'), 'utf8'),
).ids;
const OWNER = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const only = process.argv.slice(2);
const flow = [];
const note = (t) => {
  flow.push(t);
  console.log(t);
};
const shot = async (page, name, caption) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  note(`${name} — ${caption}`);
  await clear(page);
};
const step = async (name, fn) => {
  if (!only.includes(name)) return;
  try {
    await fn();
  } catch (e) {
    note(
      `${name} — FALLÓ: ${String(e.message ?? e)
        .split('\n')[0]
        .slice(0, 220)}`,
    );
    process.exitCode = 1;
  }
};
const API = 'http://localhost:3000/api/v1';
/** La API con la sesión del navegador: mismo usuario, mismas cookies, con su testigo CSRF. */
async function call(context, method, url, data) {
  const token =
    (await context.cookies()).find((c) => /XSRF-TOKEN$/.test(c.name))?.value ??
    '';
  const res = await context.request.fetch(API + url, {
    method,
    data,
    headers: {
      'x-xsrf-token': token,
      origin: 'http://localhost:4200',
      'idempotency-key': `qa-33-v3-${Date.now()}`,
    },
  });
  return { status: res.status(), json: await res.json().catch(() => null) };
}
const list = (j) =>
  Array.isArray(j) ? j : (j?.items ?? j?.data ?? j?.rows ?? []);
const confirmButton = (page) =>
  page.locator('[role="dialog"] .vx-dialog__footer button').last();

(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, OWNER, {
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const { page, context } = s;

  // Solo con la API anterior al arreglo: pasado el minuto de caché, el propietario pierde lo que paga.
  await step('v26b', async () => {
    await page.goto('about:blank');
    await new Promise((r) => setTimeout(r, 62000));
    await page.goto(`${s.base}/accounting/treasury/cash-flow`);
    await page.waitForTimeout(3500);
    await shot(
      page,
      'v26b-antes-propietario-acceso-denegado',
      `Propietario, antes del arreglo: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`,
    );
  });

  await step('v14a', async () => {
    await go(s, '#settings/users');
    await page
      .locator('tr', { hasText: 'QA Miembro33' })
      .first()
      .locator('button.btn-icon')
      .click();
    await page.waitForTimeout(500);
    await page
      .locator('.menu-item', { hasText: 'Eliminar cuenta' })
      .first()
      .click();
    await page.waitForTimeout(800);
    const dialog = page
      .locator('[role="dialog"]')
      .filter({ visible: true })
      .last();
    await mark(
      dialog.getByText(/¿Está seguro/).first(),
      'De «usted», cuando 764 textos hablan de «tú»',
      AMBER,
      'arriba',
    );
    await shot(
      page,
      'v14a-eliminar-usuario-habla-de-usted',
      `Diálogo: ${(await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 220)}`,
    );
    await page.keyboard.press('Escape');
  });

  await step('v17a', async () => {
    await go(s, '/overview');
    const edit = page.getByRole('button', { name: /Editar diseño/ }).first();
    await edit.scrollIntoViewIfNeeded();
    await edit.click();
    await page.waitForTimeout(700);
    const before = await page.evaluate(() =>
      localStorage.getItem('dashboard_layout'),
    );
    const remove = page
      .locator(
        '[class*="remove"], .widget-remove, button[title*="uitar"], button[aria-label*="uitar"]',
      )
      .filter({ visible: true })
      .first();
    note(
      `   dashboard_layout antes: ${before ? `${JSON.parse(before).length} tarjetas` : 'no existe'}`,
    );
    await remove.click();
    await page.waitForTimeout(700);
    const after = await page.evaluate(() =>
      localStorage.getItem('dashboard_layout'),
    );
    note(
      `   dashboard_layout después: ${after ? `${JSON.parse(after).length} tarjetas` : 'no existe'}`,
    );
    // Otra persona, en el mismo navegador: mismo localStorage, otra sesión.
    const layout = after;
    const guest = await openAs(browser, 'qa-miembro33-visual@example.test', {
      password: 'QaMiembro!2026',
      viewport: { width: 1500, height: 900 },
      deviceScaleFactor: 2,
    });
    note(
      `   otra persona, su propio navegador: ${await guest.page.evaluate(() => (localStorage.getItem('dashboard_layout') ? 'con diseño guardado' : 'sin diseño guardado'))}`,
    );
    await guest.page.evaluate(
      (l) => localStorage.setItem('dashboard_layout', l),
      layout,
    ); // lo que vería en ESTE navegador
    await guest.context.close();
    await page.evaluate(
      (b) =>
        b
          ? localStorage.setItem('dashboard_layout', b)
          : localStorage.removeItem('dashboard_layout'),
      before,
    );
  });

  await step('v27a', async () => {
    await go(s, '/accounting/reconciliation');
    const text = () =>
      page.locator('.dv-content-container, main').last().innerText();
    const before = await text();
    const [res] = await Promise.all([
      page.waitForResponse((r) => /apply-rules/.test(r.url()), {
        timeout: 15000,
      }),
      action(page, 'Aplicar reglas').first().click(),
    ]);
    await page.waitForTimeout(1800);
    const same = before === (await text());
    const toasts = await page
      .locator('app-toast')
      .filter({ visible: true })
      .count();
    const rules = await call(context, 'GET', '/reconciliation/rules');
    note(
      `   apply-rules → HTTP ${res.status()} · la pantalla ${same ? 'no cambia' : 'cambia'} · avisos: ${toasts} · reglas de la empresa: ${list(rules.json).length} (HTTP ${rules.status})`,
    );
    await mark(
      action(page, 'Aplicar reglas'),
      `Responde HTTP ${res.status()}, no cambia nada y no lo dice. Ninguna pantalla permite crear una regla`,
      RED,
      'abajo',
    );
    await shot(
      page,
      'v27a-aplicar-reglas-que-nadie-puede-crear',
      'Conciliación: «Aplicar reglas» no dice nada',
    );
  });

  await step('v28', async () => {
    const accounts = list(
      (await call(context, 'GET', '/chart-of-accounts')).json,
    );
    const flat = (nodes) =>
      nodes.flatMap((a) => [a, ...flat(a.children ?? [])]);
    const expense = flat(accounts).find(
      (a) =>
        a.type === 'EXPENSE' &&
        (a.isPostable ?? !a.hasChildren) &&
        a.isActive !== false,
    );
    const bill = await call(context, 'POST', '/accounts-payable', {
      vendorId: ids.supplier,
      date: '2026-01-20',
      dueDate: '2026-02-19',
      lines: [
        {
          product: 'QA-33 Alquiler de enero',
          quantity: 1,
          unitPrice: 25000,
          total: 25000,
          expenseAccountId: expense.id,
        },
      ],
    });
    note(
      `   factura de proveedor en borrador, 20 de enero → HTTP ${bill.status}`,
    );
    const periods = list(
      (await call(context, 'GET', '/accounting/periods')).json,
    );
    const january = periods.find((p) =>
      String(p.startDate).startsWith('2026-01'),
    );
    try {
      await go(s, `/accounting/closing/checklist?period=${january.id}`);
      await page.waitForTimeout(1200);
      const row = page
        .locator('tr', { hasText: /proveedor/i })
        .filter({ visible: true })
        .first();
      await mark(
        row,
        'Pendiente: una factura de proveedor sin aprobar',
        RED,
        'arriba',
      );
      await mark(
        page.locator('.closing-header .header-actions').first(),
        'Con algo pendiente, aquí NO se ofrece «Cerrar período»',
        GREEN,
        'abajo',
      );
      const offers =
        (await button(page, 'Cerrar período').count()) +
        (await button(page, 'Cerrar periodo').count());
      await shot(
        page,
        'v28a-cierre-con-pendientes-no-ofrece-cerrar',
        `Lista de cierre de enero: botones de cerrar visibles = ${offers}`,
      );

      await go(s, '/accounting/periods');
      await page.waitForTimeout(800);
      const line = page.locator('tr', { hasText: /enero/i }).first();
      await line.locator('button').first().click();
      await page.waitForTimeout(700);
      const dialog = page
        .locator('[role="dialog"]')
        .filter({ visible: true })
        .last();
      const asked = (await dialog.innerText()).replace(/\s+/g, ' ').trim();
      await mark(
        dialog,
        'El mismo cierre por otra puerta: ni una palabra de lo que está pendiente',
        RED,
        'abajo',
      );
      await shot(
        page,
        'v28b-periodos-contables-cierra-sin-avisar',
        `Diálogo: «${asked}»`,
      );
      const [closed] = await Promise.all([
        page.waitForResponse(
          (r) => /\/close/.test(r.url()) && r.request().method() !== 'GET',
          { timeout: 20000 },
        ),
        confirmButton(page).click(),
      ]);
      await page.waitForTimeout(1500);
      note(
        `   cerrar enero desde «Periodos contables» → HTTP ${closed.status()}`,
      );
      const after = page.locator('tr', { hasText: /enero/i }).first();
      await mark(
        after,
        `Enero quedó cerrado (HTTP ${closed.status()}) con la factura todavía en borrador`,
        RED,
        'abajo',
      );
      await shot(
        page,
        'v28c-enero-cerrado-con-la-factura-pendiente',
        `Fila de enero: ${(await after.innerText()).replace(/\s+/g, ' ')}`,
      );
      await go(s, `/accounting/closing/checklist?period=${january.id}`);
      await page.waitForTimeout(1200);
      note(
        `   la lista de cierre, con enero ya cerrado: ${(
          await page
            .locator('tr', { hasText: /proveedor/i })
            .filter({ visible: true })
            .first()
            .innerText()
        ).replace(/\s+/g, ' ')}`,
      );
    } finally {
      await go(s, '/accounting/periods');
      await page.waitForTimeout(600);
      const line = page.locator('tr', { hasText: /enero/i }).first();
      if (/Reabrir/i.test(await line.innerText())) {
        await line.locator('button').first().click();
        await page.waitForTimeout(600);
        await page
          .locator('[role="dialog"] input, [role="dialog"] textarea')
          .filter({ visible: true })
          .first()
          .fill('Auditoría visual QA: se deja como estaba');
        const [opened] = await Promise.all([
          page.waitForResponse((r) => /reopen/.test(r.url()), {
            timeout: 20000,
          }),
          confirmButton(page).click(),
        ]);
        await page.waitForTimeout(900);
        note(`   reabrir enero → HTTP ${opened.status()}`);
      }
      const id = bill.json?.id;
      let undone = await call(context, 'DELETE', `/accounts-payable/${id}`);
      if (undone.status >= 400)
        undone = await call(context, 'POST', `/accounts-payable/${id}/void`, {
          reason: 'QA auditoría visual: prueba terminada',
        });
      const state = await call(context, 'GET', `/accounts-payable/${id}`);
      const now = list(
        (await call(context, 'GET', '/accounting/periods')).json,
      ).find((p) => p.id === january.id);
      note(
        `   factura de prueba retirada → HTTP ${undone.status} (${state.json?.status ?? `HTTP ${state.status}`}) · enero: ${now?.status}`,
      );
    }
  });

  await step('v29', async () => {
    for (const [route, name, title] of [
      [
        '/accounting/journal-entries/import',
        'v29a-importar-asientos-sin-entrada-de-menu',
        'Importar asientos contables',
      ],
      [
        '/data-exports',
        'v29b-exportaciones-sin-entrada-de-menu',
        'Exportaciones de datos',
      ],
    ]) {
      await go(s, route);
      await page.waitForTimeout(900);
      const heading = page
        .getByRole('heading')
        .filter({ visible: true })
        .filter({ hasText: /import|export/i })
        .first();
      await mark(
        heading,
        'Funciona, pero ni el menú ni otra pantalla llevan aquí: solo se abre escribiendo la dirección',
        RED,
        'abajo',
      );
      await shot(page, name, `${title}: ${(await heading.innerText()).trim()}`);
    }
  });

  await step('v22a', async () => {
    const phone = await browser.newContext({
      storageState: await context.storageState(),
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      locale: 'es-DO',
    });
    const p = await phone.newPage();
    await p.goto(`${s.base}/overview`);
    await p.waitForSelector('app-status-bar');
    await p.waitForTimeout(2600);
    const parts = await p.evaluate(() =>
      [...document.querySelectorAll('header button')]
        .filter((b) => b.getBoundingClientRect().width)
        .map((b) => ({
          n: (
            b.getAttribute('aria-label') ||
            b.title ||
            b.innerText ||
            'Menú de la cuenta'
          )
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, 40),
          l: Math.round(b.getBoundingClientRect().left),
          r: Math.round(b.getBoundingClientRect().right),
        })),
    );
    note(
      `   390 px → ${parts.map((x) => `${x.n} ${x.l}–${x.r}${x.r > 390 ? ' FUERA' : ''}`).join(' · ')}`,
    );
    await p.screenshot({
      path: path.join(SHOTS, 'v25a-telefono-sin-menu-de-la-cuenta.png'),
    });
    note('v25a-telefono-sin-menu-de-la-cuenta — Teléfono');
    await phone.close();
  });

  await s.save();
  await browser.close();
  fs.writeFileSync(
    path.join(V, `flujo3-${only.join('-')}.txt`),
    flow.join('\n') + '\n',
  );
})().catch((e) => {
  console.error(String(e).slice(0, 400));
  process.exit(1);
});
