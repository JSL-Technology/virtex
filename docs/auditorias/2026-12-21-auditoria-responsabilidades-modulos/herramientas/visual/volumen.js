/**
 * Qué hace una lista cuando la empresa crece. Mide la respuesta (filas, KB, ms), los nodos de la página y si la
 * pantalla ofrece buscar o avisa de que está recortada. Los datos de volumen se crean y se borran por SQL aparte.
 *   QA_PASSWORD=… node volumen.js <correo> <antes|con-volumen> <salida.json> [carpeta de capturas]
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const { RED, mark, clear } = require('./marcas');
const [email, phase, outPath, shots] = process.argv.slice(2);
const LISTS = [
  {
    ruta: '/contacts/customers',
    api: /\/api\/v1\/customers(\?|$)/,
    nombre: 'Clientes',
  },
  {
    ruta: '/inventory/transfers',
    api: /\/api\/v1\/.*transfers(\?|$)/,
    nombre: 'Transferencias',
  },
];
(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, email, {
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const { page, base } = s;
  const out = fs.existsSync(outPath)
    ? JSON.parse(fs.readFileSync(outPath, 'utf8'))
    : {};
  out[phase] = {};
  for (const l of LISTS) {
    const t0 = Date.now();
    const waiting = page.waitForResponse(
      (r) => l.api.test(r.url()) && r.request().method() === 'GET',
      { timeout: 60000 },
    );
    await page.goto(base + l.ruta);
    const res = await waiting;
    const answered = Date.now() - t0;
    const body = await res.body();
    const data = JSON.parse(body.toString('utf8'));
    const rows = Array.isArray(data) ? data : (data.items ?? data.data ?? []);
    await page
      .waitForFunction(
        (n) =>
          document.querySelectorAll(
            '.dv-content-container tbody tr, main tbody tr',
          ).length >= n,
        Math.min(rows.length, 1),
        { timeout: 60000 },
      )
      .catch(() => {});
    await page
      .waitForLoadState('networkidle', { timeout: 30000 })
      .catch(() => {});
    const settled = Date.now() - t0;
    const seen = await page.evaluate(() => {
      const scope =
        [...document.querySelectorAll('vx-list-shell')]
          .filter((e) => e.offsetParent !== null)
          .at(-1) ?? document.body;
      return {
        filas: scope.querySelectorAll('tbody tr').length,
        nodos: document.querySelectorAll('*').length,
        buscador: scope.querySelectorAll(
          'input[type="search"], input[placeholder*="uscar"]',
        ).length,
        paginador: scope.querySelectorAll(
          'vx-pager, [class*="pager"], [class*="pagin"]',
        ).length,
        cabecera: (
          scope.querySelector('header, [class*="ls__head"]')?.innerText ?? ''
        )
          .replace(/\s+/g, ' ')
          .trim(),
        avisa: /recort|primer[ao]s \d|solo se muestran|hay más/i.test(
          scope.innerText.slice(0, 1500),
        ),
      };
    });
    const url = new URL(res.url());
    out[phase][l.nombre] = {
      peticion: `GET ${url.pathname}${url.search}`,
      filas_recibidas: rows.length,
      kb: Math.round(body.length / 1024),
      respuesta_ms: answered,
      asentada_ms: settled,
      ...seen,
    };
    if (shots) {
      if (l.nombre === 'Clientes')
        await mark(
          page
            .locator('vx-list-shell')
            .filter({ visible: true })
            .last()
            .locator('h1, h2')
            .first(),
          `${rows.length.toLocaleString('en-US')} filas y ${(body.length / 1048576).toFixed(1)} MB en una sola respuesta, sin páginas ni buscador en la lista`,
          RED,
          'abajo',
        );
      else
        await mark(
          page
            .locator('vx-list-shell')
            .filter({ visible: true })
            .last()
            .locator('h1, h2')
            .first(),
          'La empresa tiene más: el servidor corta en 500 y la pantalla no lo dice',
          RED,
          'abajo',
        );
      await page.waitForTimeout(300);
      await page.screenshot({
        path: path.join(
          shots,
          l.nombre === 'Clientes'
            ? 'v30a-clientes-5000-en-una-respuesta.png'
            : 'v30b-transferencias-cortadas-en-500.png',
        ),
      });
      await clear(page);
    }
  }
  fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out[phase], null, 1));
  await s.save();
  await browser.close();
})().catch((e) => {
  console.error('volumen:', String(e.message ?? e).split('\n')[0]);
  process.exit(1);
});
