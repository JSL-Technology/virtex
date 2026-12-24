/**
 * Consistencia, carga y escala de todas las pantallas del menú, en una sola pasada y como propietario.
 *   node consistencia.js <inventario-ui.json> <correo> <salida.json>
 * Por pantalla: título del navegador y encabezado, margen del contenido, dónde queda la acción principal,
 * y qué pide a la API (peticiones, repetidas, tamaño y si las listas piden una página o todo).
 * Solo abre pantallas; no pulsa nada.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const { openAs } = require('./sesion');
const [inventoryPath, email, outPath] = process.argv.slice(2);
const inventory = JSON.parse(fs.readFileSync(inventoryPath, 'utf8'));
const routes = [
  ...new Map(
    inventory.modulos.flatMap((m) =>
      m.rutas
        .filter((r) => r.menuLabel && !r.path.includes(':'))
        .map((r) => [
          r.path,
          { ruta: r.path, modulo: m.titulo, menu: r.menuLabel, clase: r.kind },
        ]),
    ),
  ).values(),
];
const measure = () => {
  const visible = (e) =>
    e.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) &&
    e.getBoundingClientRect().width > 0;
  const panels = [
    ...document.querySelectorAll(
      '.dv-content-container > *, .dv-content-container',
    ),
  ].filter(visible);
  const panel = panels.sort(
    (a, b) =>
      b.getBoundingClientRect().width * b.getBoundingClientRect().height -
      a.getBoundingClientRect().width * a.getBoundingClientRect().height,
  )[0];
  if (!panel) return null;
  const P = panel.getBoundingClientRect();
  const h =
    [...panel.querySelectorAll('h1')].find(visible) ??
    [...panel.querySelectorAll('h2, h3')].find(visible);
  const H = h?.getBoundingClientRect();
  // El margen es el de lo primero que se ve: el menor borde izquierdo de texto, campo, botón o tabla.
  const items = [
    ...panel.querySelectorAll(
      'h1, h2, h3, p, table, input, select, button, a, label',
    ),
  ]
    .filter(visible)
    .map((e) => e.getBoundingClientRect())
    .filter((b) => b.left >= P.left - 1 && b.top < P.bottom);
  const left = items.length
    ? Math.min(...items.map((b) => b.left)) - P.left
    : null;
  const right = items.length
    ? P.right - Math.max(...items.map((b) => b.right))
    : null;
  const primary = [...panel.querySelectorAll('button, a')]
    .filter(visible)
    .find((b) => /primary/.test(b.className));
  const B = primary?.getBoundingClientRect();
  return {
    encabezado: h ? h.innerText.replace(/\s+/g, ' ').trim().slice(0, 60) : null,
    nivel: h?.tagName ?? null,
    letra: h ? Math.round(parseFloat(getComputedStyle(h).fontSize)) : null,
    margen_izq: left === null ? null : Math.round(left),
    margen_der: right === null ? null : Math.round(right),
    encabezado_izq: H ? Math.round(H.left - P.left) : null,
    principal: primary
      ? {
          texto: (primary.innerText || primary.getAttribute('aria-label') || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 40),
          zona: `${B.top - P.top < 110 ? 'arriba' : B.top - P.top > P.height - 110 ? 'abajo' : 'medio'}-${B.left - P.left > P.width / 2 ? 'derecha' : 'izquierda'}`,
        }
      : null,
    filas: panel.querySelectorAll('tbody tr').length,
  };
};
(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, email, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const state = await s.context.storageState();
  const out = [];
  const N = 4;
  await Promise.all(
    Array.from({ length: N }, async (_, k) => {
      // Un contexto por hilo: el espacio de trabajo guarda las pestañas abiertas y dos hilos en uno se pisarían.
      const context =
        k === 0
          ? s.context
          : await browser.newContext({
              storageState: state,
              viewport: { width: 1500, height: 900 },
              locale: 'es-DO',
            });
      for (const r of routes.filter((_, i) => i % N === k)) {
        const page = await context.newPage();
        const calls = [];
        const errors = [];
        page.on('response', async (res) => {
          const u = res.url();
          if (!u.includes('/api/') || res.request().method() !== 'GET') return;
          const e = {
            ruta: u.replace(/.*\/api\/v1/, ''),
            estado: res.status(),
          };
          calls.push(e);
          const b = await res.body().catch(() => null);
          if (b) {
            e.bytes = b.length;
            try {
              const j = JSON.parse(b.toString('utf8'));
              const list = Array.isArray(j)
                ? j
                : ['items', 'data', 'rows', 'results']
                    .map((x) => j?.[x])
                    .find(Array.isArray);
              if (list) e.filas = list.length;
              e.con_total =
                !Array.isArray(j) &&
                j &&
                typeof j === 'object' &&
                [
                  'total',
                  'totalItems',
                  'meta',
                  'pagination',
                  'nextCursor',
                  'hasMore',
                ].some((x) => x in j);
            } catch {}
          }
        });
        page.on('pageerror', (e) =>
          errors.push(String(e.message).slice(0, 160)),
        );
        const t0 = Date.now();
        try {
          await page.goto(s.base + r.ruta, { waitUntil: 'domcontentloaded' });
          await page
            .waitForLoadState('networkidle', { timeout: 8000 })
            .catch(() => {});
          const ms = Date.now() - t0;
          await page.waitForTimeout(350);
          if (/\/auth\//.test(page.url())) throw new Error('SIN_SESION');
          out.push({
            ...r,
            titulo: (await page.title()).replace(/ \| .*/, ''),
            ms,
            ...(await page.evaluate(measure)),
            api: calls,
            errores: errors,
          });
        } catch (e) {
          out.push({ ...r, fallo: String(e.message).split('\n')[0] });
        }
        await page.close();
      }
    }),
  );
  await s.save();
  await browser.close();
  fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
  if (out.some((x) => x.fallo === 'SIN_SESION')) {
    console.error('la sesión caducó: no hay medición');
    process.exit(2);
  }
  console.log(
    `pantallas ${out.length} · fallos ${out.filter((x) => x.fallo).length}`,
  );
})();
