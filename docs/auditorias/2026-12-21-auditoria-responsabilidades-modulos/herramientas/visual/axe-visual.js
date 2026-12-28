/**
 * Auditoría visual #33 — accesibilidad: axe-core 4.10.2 (el del repositorio) contra 25 pantallas en
 * vivo, con las reglas de WCAG 2.0/2.1/2.2 A y AA. Escribe axe-resultados.json y, para las reglas
 * más repetidas, una captura con los nodos señalados.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const {
  signIn,
  mark,
  clearMarks,
  RED,
  AMBER,
  SHOTS,
  V,
  OWNER,
} = require('./shots-visual');

const AXE = require.resolve('axe-core/axe.min.js');
const AXE_VERSION = require('axe-core/package.json').version;
const company = require('./comun').company;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const SCREENS = [
  ['Inicio', '/overview'],
  ['Ventas › Facturas', '/invoices'],
  ['Ventas › Factura FAC-00000001', `/invoices/${company.invoiceId}`],
  ['Ventas › Cotizaciones', '/quotes'],
  ['Ventas › Clientes', '/contacts/customers'],
  ['Compras › Facturas', '/accounts-payable'],
  ['Compras › Órdenes de compra', '/purchasing/orders'],
  ['Inventario › Productos', '/inventory/products'],
  ['Inventario › Existencias', '/inventory/stock'],
  ['Inventario › Almacenes', '/masters/warehouses'],
  ['Contabilidad › Asientos', '/accounting/journal-entries'],
  ['Contabilidad › Plan de cuentas', '/accounting/chart-of-accounts'],
  [
    'Contabilidad › Balance general',
    '/reports/financial-statements/balance-sheet',
  ],
  ['Tesorería › Tablero', '/accounting/treasury'],
  ['RR.HH. › Empleados', '/hcm/employees'],
  ['RR.HH. › Departamentos', '/hcm/departments'],
  ['RR.HH. › Nóminas', '/payroll/runs'],
  ['Análisis › Reportes', '/reports'],
  ['Mi trabajo › Todos los documentos', '/documents/repository'],
  ['Mi trabajo › Flujos de trabajo', '/workflows'],
  ['Mi trabajo › Aprobaciones', '/approvals'],
  ['Ajustes › Usuarios', '#settings/users'],
  ['Ajustes › Marca de la empresa', '#settings/branding'],
  ['Ajustes › Perfil de la empresa', '#settings/profile'],
];

async function runAxe(page) {
  if (!(await page.evaluate(() => typeof window.axe !== 'undefined')))
    await page.addScriptTag({ path: AXE });
  return page.evaluate(async (tags) => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations'],
    });
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      tags: v.tags.filter((t) => /^wcag\d/.test(t)),
      nodes: v.nodes.length,
      examples: v.nodes
        .slice(0, 4)
        .map((n) => ({
          target: n.target.join(' '),
          html: n.html.slice(0, 220),
          summary: (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 260),
        })),
    }));
  }, TAGS);
}

(async () => {
  const browser = await chromium.launch();
  const results = [];
  try {
    // La página de inicio de sesión, sin sesión.
    const anon = await browser.newContext({
      viewport: { width: 1500, height: 900 },
      deviceScaleFactor: 1,
      locale: 'es-DO',
    });
    const login = await anon.newPage();
    await login.goto('http://localhost:4200/es/auth/login');
    await login
      .locator('input[autocomplete="username"]')
      .waitFor({ timeout: 60000 });
    await login.waitForTimeout(1500);
    results.push({
      pantalla: 'Inicio de sesión',
      ruta: '/es/auth/login',
      violaciones: await runAxe(login),
    });
    console.log(`Inicio de sesión: ${results[0].violaciones.length} reglas`);
    await anon.close();

    const { page, base } = await signIn(browser, OWNER, 'QaVerificador!2026');
    for (const [name, path] of SCREENS) {
      try {
        if (path.startsWith('#')) {
          await page.goto(`${base}/overview`);
          await page.waitForTimeout(1200);
          await page.goto(`${base}${path}`);
          await page
            .locator('[role="dialog"]')
            .first()
            .waitFor({ timeout: 30000 });
        } else {
          await page.goto(`${base}${path}`);
        }
        await page
          .waitForLoadState('networkidle', { timeout: 30000 })
          .catch(() => {});
        await page.waitForTimeout(2500);
        const violations = await runAxe(page);
        results.push({
          pantalla: name,
          ruta: path.startsWith('#')
            ? path
            : path.replace(company.invoiceId, ':id'),
          violaciones: violations,
        });
        console.log(
          `${name}: ${violations.length} reglas, ${violations.reduce((a, v) => a + v.nodes, 0)} nodos`,
        );
      } catch (error) {
        console.log(`✗ ${name}: ${String(error.message).split('\n')[0]}`);
        results.push({
          pantalla: name,
          ruta: path,
          error: String(error.message).split('\n')[0],
        });
      }
    }

    // Resumen por regla.
    const byRule = {};
    for (const r of results) {
      for (const v of r.violaciones || []) {
        const e = (byRule[v.id] ||= {
          id: v.id,
          impact: v.impact,
          help: v.help,
          helpUrl: v.helpUrl,
          tags: v.tags,
          pantallas: 0,
          nodos: 0,
          ejemplos: [],
        });
        e.pantallas += 1;
        e.nodos += v.nodes;
        if (e.ejemplos.length < 3)
          e.ejemplos.push({ pantalla: r.pantalla, ...v.examples[0] });
      }
    }
    const order = { critical: 0, serious: 1, moderate: 2, minor: 3 };
    const resumen = Object.values(byRule).sort(
      (a, b) => order[a.impact] - order[b.impact] || b.pantallas - a.pantallas,
    );
    fs.writeFileSync(
      `${V}/axe-resultados.json`,
      JSON.stringify(
        {
          axe: AXE_VERSION,
          etiquetas: TAGS,
          pantallas: results.length,
          resumen,
          detalle: results,
        },
        null,
        1,
      ),
    );
    console.log('\nRESUMEN POR REGLA');
    for (const e of resumen)
      console.log(
        `${e.impact.padEnd(9)} ${e.id.padEnd(28)} pantallas ${String(e.pantallas).padStart(2)} · nodos ${String(e.nodos).padStart(4)} · ${e.tags.join(',')} · ${e.help}`,
      );

    // Capturas de las reglas más extendidas: los nodos señalados en una pantalla representativa.
    const shots = [];
    for (const e of resumen.slice(0, 4)) {
      const where = results.find((r) =>
        (r.violaciones || []).some((v) => v.id === e.id && v.nodes > 0),
      );
      if (!where) continue;
      const path = SCREENS.find(([n]) => n === where.pantalla);
      if (!path) continue;
      if (path[1].startsWith('#')) {
        await page.goto(`${base}/overview`);
        await page.waitForTimeout(1000);
      }
      await page.goto(`${base}${path[1]}`);
      await page
        .waitForLoadState('networkidle', { timeout: 30000 })
        .catch(() => {});
      await page.waitForTimeout(2500);
      const v = (await runAxe(page)).find((x) => x.id === e.id);
      if (!v) continue;
      const targets = await page.evaluate(async (id) => {
        const r = await window.axe.run(document, {
          runOnly: { type: 'rule', values: [id] },
        });
        return (r.violations[0]?.nodes || [])
          .slice(0, 6)
          .map((n) => n.target[0]);
      }, e.id);
      let n = 0;
      for (const t of targets) {
        const loc = page.locator(t).first();
        if (await loc.count()) {
          await mark(
            loc,
            n === 0
              ? `${e.id} (${e.impact}) · ${e.nodos} nodos en ${e.pantallas} pantallas`
              : '',
            e.impact === 'critical' || e.impact === 'serious' ? RED : AMBER,
          );
          n += 1;
        }
      }
      const file = `v15${String.fromCharCode(97 + shots.length)}-axe-${e.id}`;
      await page.screenshot({ path: `${SHOTS}/${file}.png` });
      shots.push(`${file} (${where.pantalla})`);
      await clearMarks(page);
    }
    console.log('\nCapturas:', shots.join(' · '));
  } finally {
    await browser.close();
  }
})();
