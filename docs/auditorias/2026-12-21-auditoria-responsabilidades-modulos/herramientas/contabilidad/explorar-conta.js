/**
 * Abre cada pantalla de Contabilidad como la persona indicada y guarda una foto de trabajo, sus títulos, sus acciones,
 * cuántas llamadas hace a la API y las que le rechazan. Uso: node explorar-conta.js <Empresa> <persona> <carpeta> [filtro]
 */
const os = require('os');
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const DIR = path.join(
  process.env.AUDITORIA_DIR || path.join(os.tmpdir(), 'auditoria-33'),
  'contabilidad',
);
const [company, who, out, filtro = ''] = process.argv.slice(2);
const emp = JSON.parse(fs.readFileSync(`${DIR}/datos/empresas.json`));
const b = JSON.parse(fs.readFileSync(`${DIR}/datos/base.json`));
const inv = JSON.parse(fs.readFileSync(path.join(DIR, 'inventario-ui.json')));
const DOC = {
  '/accounting/chart-of-accounts/:id/edit': b.account,
  '/accounting/journal-entries/:id/edit': b.entry,
  '/accounting/ledgers/:id/edit': b.ledger,
  '/accounting/general-ledger/:accountId': b.account,
  '/accounting/recurring-entries/:id': b.recurring,
  '/accounting/entry-templates/:id': b.template,
  '/accounting/journals/:id/edit': b.journal,
  '/accounting/fixed-assets/depreciation-runs/:id': b.depRun,
  '/accounting/fixed-assets/categories/:id': b.category,
  '/accounting/fixed-assets/categories/:id/revaluation': b.category,
  '/accounting/fixed-assets/:id': b.asset,
  '/accounting/fixed-assets/:id/edit': b.asset,
  '/accounting/fixed-assets/:id/capitalization': b.asset,
  '/accounting/fixed-assets/:id/events/new': b.asset,
  '/accounting/fixed-assets/:id/dispose': b.asset,
  '/accounting/budgets/:id': b.budget,
  '/accounting/audit-adjustments/:id': b.auditAdjustment,
};
const rutas = inv.modulos
  .filter((m) => /^contabilidad/.test(m.id ?? m.nombre ?? m.key))
  .flatMap((m) => m.rutas)
  .map((r) => r.path)
  .filter((p) => filtro.split(',').some((parte) => p.includes(parte)));
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const N = Number(process.env.PARALELO ?? 3);
  const first = await openAs(browser, emp[company][who], {
    password: who === 'owner' ? 'QaVerificador!2026' : 'QaMiembro!2026',
  });
  const state = await first.context.storageState();
  const base = first.base;
  await first.context.close();
  const todo = rutas.map((p, i) => ({ p, i }));
  const res = [];
  const worker = async () => {
    const context = await browser.newContext({
      viewport: { width: 1500, height: 900 },
      locale: 'es-DO',
      storageState: state,
    });
    const page = await context.newPage();
    let calls = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/v1/'))
        calls.push([
          r.request().method(),
          new URL(r.url()).pathname
            .replace('/api/v1', '')
            .replace(/[0-9a-f-]{36}/g, ':id'),
          r.status(),
        ]);
    });
    await page.goto(`${base}/overview`);
    await page.waitForSelector('nav.rail', { timeout: 30000 });
    while (todo.length) {
      const { p, i } = todo.shift();
      const id = DOC[p];
      const url = id ? p.replace(/:\w+/, id) : p;
      if (/:/.test(url)) {
        res.push({ i, p, falta: 'sin documento QA' });
        continue;
      }
      calls = [];
      const t = Date.now();
      await page.goto(base + url);
      await page
        .waitForLoadState('networkidle', { timeout: 9000 })
        .catch(() => {});
      await page.waitForTimeout(350);
      const ms = Date.now() - t;
      const info = await page.evaluate(() => {
        const root =
          [
            ...document.querySelectorAll(
              '.dv-content-container, .dv-groupview, main',
            ),
          ]
            .filter((e) => e.checkVisibility())
            .pop() ?? document.body;
        const vis = (e) =>
          e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        const tx = (e) =>
          (e.innerText || e.getAttribute('aria-label') || e.title || '')
            .replace(/\s+/g, ' ')
            .trim();
        return {
          url: location.pathname.replace(/^\/es\/e\/[^/]+/, ''),
          tab: [
            ...document.querySelectorAll(
              '.dv-tab.dv-active-tab, .dv-tab[aria-selected="true"]',
            ),
          ]
            .map((e) => e.innerText.trim())
            .pop(),
          h: [...root.querySelectorAll('h1,h2,h3')]
            .filter(vis)
            .map(tx)
            .slice(0, 12),
          acciones: [...root.querySelectorAll('button, a')]
            .filter(vis)
            .map((e) => `${tx(e)}${e.disabled ? ' (deshabilitado)' : ''}`)
            .filter(Boolean)
            .slice(0, 60),
          campos: [...root.querySelectorAll('label')]
            .filter(vis)
            .map(tx)
            .filter(Boolean)
            .slice(0, 40),
          columnas: [...root.querySelectorAll('thead th')]
            .filter(vis)
            .map(tx)
            .slice(0, 24),
          filas: root.querySelectorAll('tbody tr').length,
        };
      });
      const file = `${String(i + 1).padStart(2, '0')}${p.replace(/[/:]+/g, '-')}.png`;
      await page.screenshot({ path: path.join(out, file) });
      const bad = calls.filter((c) => c[2] >= 400);
      res.push({
        i,
        p,
        ms,
        llamadas: calls.length,
        rechazadas: bad,
        file,
        ...info,
      });
    }
    await context.close();
  };
  await Promise.all(Array.from({ length: N }, worker));
  res.sort((a, z) => a.i - z.i);
  fs.writeFileSync(
    path.join(out, 'resultado.json'),
    JSON.stringify(res, null, 1),
  );
  await browser.close();
  for (const r of res)
    console.log(
      String(r.i + 1).padStart(2),
      r.p.padEnd(58),
      r.falta ??
        `${r.ms} ms · ${r.llamadas} llamadas${r.rechazadas.length ? ' · RECHAZA ' + JSON.stringify(r.rechazadas) : ''}${r.url !== r.p && !/:/.test(r.p) ? ' · acabó en ' + r.url : ''} · ${r.h.slice(0, 2).join(' / ')}`,
    );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
