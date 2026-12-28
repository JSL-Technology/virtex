/** Recorre las pantallas del menú y anota las indicaciones «Ajustes › …» / «Configuración › …» que se leen. node indicaciones_en_vivo.js <inventario> <correo> <salida.json> */
const { chromium } = require('playwright');
const fs = require('fs');
const { openAs } = require('./sesion');
const [inventoryPath, email, outPath] = process.argv.slice(2);
const inv = JSON.parse(fs.readFileSync(inventoryPath, 'utf8'));
const routes = [
  ...new Set([
    ...inv.modulos.flatMap((m) =>
      m.rutas
        .filter((r) => r.menuLabel && !r.path.includes(':'))
        .map((r) => r.path),
    ),
    '/invoices/new',
    '/quotes/new',
    '/accounts-payable/new',
    '/purchasing/orders/new',
    '/accounting/fixed-assets/new',
    '/payroll/runs/new',
  ]),
];
(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, email, {
    viewport: { width: 1500, height: 900 },
  });
  const found = [];
  const queue = [...routes];
  const pages = [s.page, await s.context.newPage(), await s.context.newPage()];
  await Promise.all(
    pages.map(async (page) => {
      while (queue.length) {
        const r = queue.shift();
        try {
          await page.goto(s.base + r);
          await page
            .waitForLoadState('networkidle', { timeout: 9000 })
            .catch(() => {});
          await page.waitForTimeout(500);
          const hits = await page.evaluate(() => {
            const t = document.body.innerText;
            return [
              ...t.matchAll(
                /[^\n]{0,160}(Ajustes|Configuración)\s*[›→]\s*[^\n]{0,60}/g,
              ),
            ].map((m) => m[0].trim());
          });
          for (const h of new Set(hits)) found.push({ ruta: r, texto: h });
        } catch (e) {
          found.push({ ruta: r, error: String(e.message).split('\n')[0] });
        }
      }
    }),
  );
  fs.writeFileSync(outPath, JSON.stringify(found, null, 1));
  for (const f of found) console.log(f.ruta, '|', f.texto ?? f.error);
  await s.save();
  await browser.close();
})();
