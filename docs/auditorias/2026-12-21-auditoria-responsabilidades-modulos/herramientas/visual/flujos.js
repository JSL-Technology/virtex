/** Flujos vistos como propietario: qué pasa al pulsar «Aplicar reglas», dónde está «Revertir asiento», pantallas sin puerta, títulos de pestaña del navegador. Solo mira: no confirma ningún diálogo. */
const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('./sesion');
const [email, dir] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, email, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const tab = async (name, route, fn) => {
    const page = await s.context.newPage();
    const api = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/') && r.request().method() !== 'GET')
        api.push(
          `${r.status()} ${r.request().method()} ${
            r
              .url()
              .replace(/.*\/api\/v1/, '')
              .replace(/[0-9a-f-]{36}/g, ':id')
              .split('?')[0]
          }`,
        );
    });
    try {
      await page.bringToFront();
      await page.goto(s.base + route);
      await page
        .waitForLoadState('networkidle', { timeout: 9000 })
        .catch(() => {});
      await page.waitForTimeout(900);
      const title = await page.title();
      const lang = await page.evaluate(() => document.documentElement.lang);
      const extra = fn ? await fn(page, api) : '';
      await page.screenshot({
        path: path.join(dir, `${name}.jpg`),
        type: 'jpeg',
        quality: 76,
      });
      console.log(
        `${name} | ${route} | título «${title}» | lang=${lang} | ${extra ?? ''}`,
      );
    } catch (e) {
      console.log(`${name} FALLÓ ${String(e.message).split('\n')[0]}`);
    }
    await page.close();
  };
  await tab('f1-lista-de-cierre', '/accounting/closing/checklist', async (p) =>
    (await p.locator('.data-table tbody tr').allInnerTexts())
      .map((t) => t.replace(/\s+/g, ' ').trim())
      .join(' ‖ '),
  );
  await tab('f2-periodos-cerrar', '/accounting/periods', async (p) => {
    const b = p
      .getByRole('button', { name: 'Cerrar período', exact: true })
      .filter({ visible: true });
    const n = await b.count();
    if (n) {
      await b.first().click();
      await p.waitForTimeout(700);
    }
    return `botones «Cerrar período»: ${n}; diálogo: ${(
      await p
        .locator('[role="dialog"]')
        .last()
        .innerText()
        .catch(() => '—')
    ).replace(/\s+/g, ' ')}`;
  });
  await tab(
    'f3-aplicar-reglas',
    '/accounting/reconciliation',
    async (p, api) => {
      const before = await p
        .locator('main, .dv-content-container')
        .last()
        .innerText();
      await p.locator('button', { hasText: 'Aplicar reglas' }).first().click();
      await p.waitForTimeout(2500);
      const after = await p
        .locator('main, .dv-content-container')
        .last()
        .innerText();
      return `llamadas ${api.join(', ')}; texto idéntico antes y después: ${before === after}; avisos: ${await p.locator('app-toast').count()}`;
    },
  );
  await tab(
    'f4-asientos-clic-derecho',
    '/accounting/journal-entries',
    async (p) => {
      const row = p.locator('tbody tr').first();
      await row.click({ button: 'right', position: { x: 300, y: 12 } });
      const m = p.locator('[role="menu"]').filter({ visible: true }).first();
      await m.waitFor({ timeout: 5000 });
      return `menú: ${(await m.innerText())
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
        .join(
          ' · ',
        )}; visibles en la fila: ${(await row.innerText()).replace(/\s+/g, ' ')}`;
    },
  );
  await tab(
    'f5-importar-asientos-sin-puerta',
    '/accounting/journal-entries/import',
  );
  await tab('f6-exportar-datos-sin-puerta', '/data-exports');
  await tab('f7-inicio', '/overview');
  await tab('f8-antiguedad', '/reports/aging/receivables');
  await s.save();
  await browser.close();
})();
