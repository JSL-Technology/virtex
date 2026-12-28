/**
 * Comprueba en el navegador lo que dice `acciones_vs_permisos.mjs`: abre cada pantalla señalada como
 * una persona de SOLO CONSULTA y mira si la acción está ahí, visible y habilitada.
 *
 *   node verificar_en_vivo.js <hallazgos.json> <documentos.json> <correo.txt|correo> <salida.json> [ROL]
 *
 * Con ROL (MEMBER, SELLER, ACCOUNTANT) busca las acciones que la herramienta estática dice que ese
 * rol de fábrica encontraría y la API le rechazaría; sin él, todas las de quien solo consulta.
 *
 * Solo mira el contenido de la pantalla: ni el menú lateral, ni las pestañas, ni las cabeceras de
 * tabla. El texto tiene que ser exacto, salvo en las etiquetas que llevan un dato dentro. No pulsa
 * nada que escriba.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const { openAs } = require('./sesion');
const [findingsPath, docsPath, who, outPath, role] = process.argv.slice(2);
const report = JSON.parse(fs.readFileSync(findingsPath, 'utf8'));
const hallazgos = role
  ? report.roles_de_fabrica.find((r) => r.rol === role).acciones_rechazadas
  : report.hallazgos;
const ids = JSON.parse(fs.readFileSync(docsPath, 'utf8')).ids;
const EMAIL = fs.existsSync(who) ? fs.readFileSync(who, 'utf8').trim() : who;
const PASSWORD = process.env.QA_PASSWORD || 'QaMiembro!2026';

const DOCUMENT = {
  '/accounts-payable/:id': ids.bill,
  '/purchasing/orders/:id/edit': ids.order,
  '/purchasing/requisitions/:id/edit': ids.requisition,
  '/accounting/entry-templates/:id': ids.template,
  '/accounting/budgets/:id': ids.budget,
  '/payroll/runs/:id': ids.run,
  '/quotes/:id/edit': ids.quote,
  '/invoices/:id': ids.invoice,
  '/inventory/transfers/:id': ids.transfer,
  '/hcm/employees/:id/edit': ids.employee,
};
const byPage = new Map();
for (const f of hallazgos.filter((x) => !x.secundaria)) {
  let url = f.ruta;
  if (url.includes('/:')) {
    const id = DOCUMENT[url];
    if (!id) continue;
    url = url.replace(/:\w+/, id);
  }
  if (!byPage.has(f.ruta)) byPage.set(f.ruta, { ruta: f.ruta, url, items: [] });
  byPage.get(f.ruta).items.push(f);
}
const sinDocumento = [
  ...new Set(
    hallazgos
      .filter(
        (f) => !f.secundaria && f.ruta.includes('/:') && !DOCUMENT[f.ruta],
      )
      .map((f) => f.ruta),
  ),
];

function look(items) {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const outside =
    'nav, thead, th, [role="tablist"], [role="tab"], aside.sm-sidebar, app-sidebar, app-topbar, app-toast';
  const nodes = [
    ...document.querySelectorAll(
      'button, a, [role="button"], [role="menuitem"], input[type="submit"]',
    ),
  ].filter(
    (el) =>
      !el.closest(outside) &&
      el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) &&
      el.getBoundingClientRect().width > 0,
  );
  const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return items.map((f) => {
    const dynamic = /\{\{.*?\}\}/.test(f.etiqueta);
    const label = norm(
      f.etiqueta.replace(/\{\{.*?\}\}/g, ' ').replace(/\(\s*\)/g, ' '),
    );
    const shape = dynamic
      ? new RegExp(
          '^' +
            f.etiqueta
              .toLowerCase()
              .split(/\{\{.*?\}\}/)
              .map((t) => escape(t).replace(/\s+/g, '\\s*'))
              .join('.*') +
            '$',
        )
      : null;
    let hits = [];
    if (/^\//.test(f.llamada)) {
      const pattern = new RegExp(
        f.llamada
          .split('?')[0]
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          .replace(/:x/g, '[^/?#]+') + '($|[?#])',
      );
      hits = nodes.filter(
        (el) =>
          el.tagName === 'A' && pattern.test(el.getAttribute('href') || ''),
      );
    }
    if (!hits.length && label.length > 2 && !label.startsWith('(')) {
      const all = (el) => [
        norm(el.innerText),
        norm(el.getAttribute('aria-label')),
        norm(el.getAttribute('title')),
      ];
      hits = nodes.filter((el) =>
        all(el).some((t) => t === label || (shape && t && shape.test(t))),
      );
    }
    const enabled = hits.filter(
      (el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true',
    );
    return {
      etiqueta: f.etiqueta,
      llamada: f.llamada,
      necesita: f.necesita,
      visibles: hits.length,
      habilitadas: enabled.length,
      texto: hits[0]
        ? (hits[0].innerText || hits[0].getAttribute('aria-label') || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60)
        : '',
    };
  });
}

(async () => {
  const browser = await chromium.launch();
  // SOLO='#settings/users' repite una pantalla y conserva el resto del resultado anterior.
  const pages = [...byPage.values()].filter(
    (p) => !process.env.SOLO || p.ruta === process.env.SOLO,
  );
  const results = [];
  const { context, base, save } = await openAs(browser, EMAIL, {
    password: PASSWORD,
    viewport: { width: 1500, height: 1400 },
  });
  const worker = async (slice) => {
    const page = await context.newPage();
    for (const p of slice) {
      try {
        await page.goto(
          p.url.startsWith('#')
            ? `${base}/overview${p.url}`
            : `${base}${p.url}`,
        );
        await page
          .waitForLoadState('networkidle', { timeout: 15000 })
          .catch(() => {});
        await page.waitForTimeout(p.url.startsWith('#') ? 1500 : 700);
        const stepUp = page
          .locator('[role="dialog"] input[type="password"]')
          .filter({ visible: true })
          .first();
        if (await stepUp.count()) {
          await stepUp.fill(PASSWORD);
          await page
            .getByRole('button', { name: 'Confirmar', exact: true })
            .click();
          await page.waitForTimeout(2200);
        }
        if (p.ruta === '#settings/users') {
          // El menú «…» de una fila; si no se abre, la pantalla queda como error y no como «no están».
          await page
            .locator('tbody tr', { has: page.locator('button.btn-icon') })
            .nth(1)
            .locator('button.btn-icon')
            .first()
            .click({ timeout: 15000 });
          // En una pestaña de fondo la animación de apertura no avanza: se trae al frente y se espera.
          await page.bringToFront();
          await page.waitForFunction(
            () => {
              const m = document.querySelector('.windows-menu');
              return m && Number(getComputedStyle(m).opacity) === 1;
            },
            null,
            { timeout: 8000 },
          );
          await page.waitForTimeout(500);
        }
        // Sin sesión todas las pantallas son la de entrada: eso es no haber medido, no «cero acciones».
        if (/\/(login|auth)(\/|$|\?)/.test(page.url()))
          throw new Error('SIN_SESION');
        const denied = /\/unauthorized/.test(page.url());
        results.push({
          ruta: p.ruta,
          abierta: !denied,
          acciones: await page.evaluate(look, p.items),
        });
      } catch (error) {
        results.push({
          ruta: p.ruta,
          error: String(error).slice(0, 160),
          acciones: [],
        });
      }
    }
    await page.close();
  };
  const N = 5;
  await Promise.all(
    Array.from({ length: N }, (_, i) =>
      worker(pages.filter((_, k) => k % N === i)),
    ),
  );
  await save();
  await browser.close();
  if (results.some((r) => /SIN_SESION/.test(r.error ?? ''))) {
    console.error(
      'La sesión caducó a mitad de la medición: resultado descartado.',
    );
    process.exit(2);
  }
  if (process.env.SOLO)
    results.push(
      ...JSON.parse(fs.readFileSync(outPath, 'utf8')).resultados.filter(
        (r) => r.ruta !== process.env.SOLO,
      ),
    );
  const flat = results.flatMap((r) =>
    r.acciones.map((a) => ({ ruta: r.ruta, ...a })),
  );
  const seen = flat.filter((a) => a.habilitadas > 0);
  const summary = {
    pantallas_abiertas: results.filter((r) => r.abierta).length,
    pantallas_con_error: results.filter((r) => r.error).length,
    acciones_buscadas: flat.length,
    vistas_y_habilitadas: seen.length,
    pantallas_sin_documento_qa: sinDocumento,
  };
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        resumen: summary,
        resultados: results.sort((a, b) => a.ruta.localeCompare(b.ruta)),
      },
      null,
      1,
    ),
  );
  console.log(JSON.stringify(summary, null, 1));
  for (const r of results) {
    if (r.error) console.log('ERROR', r.ruta, r.error);
    if (!r.abierta && !r.error) console.log('DENEGADA', r.ruta);
    const on = r.acciones
      .filter((a) => a.habilitadas)
      .map(
        (a) =>
          a.etiqueta.replace(/\s+/g, ' ').slice(0, 28) ||
          a.llamada.slice(0, 30),
      );
    const off = r.acciones
      .filter((a) => !a.habilitadas)
      .map(
        (a) =>
          (a.etiqueta.replace(/\s+/g, ' ').slice(0, 28) ||
            a.llamada.slice(0, 30)) + (a.visibles ? ' (deshabilitada)' : ''),
      );
    console.log(
      `${r.ruta}\n   SÍ: ${on.join(' · ') || '—'}\n   no: ${off.join(' · ') || '—'}`,
    );
  }
})();
