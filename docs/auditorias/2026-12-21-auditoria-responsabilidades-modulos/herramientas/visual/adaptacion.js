/**
 * Teléfono (390×844), reflujo a 320 px (WCAG 1.4.10) y contraste en modo oscuro (WCAG 1.4.3).
 *   node adaptacion.js <axe.min.js> <correo> <salida.json> [carpeta de capturas]
 * Solo mira: abre cada pantalla, mide y, si se pide, guarda una captura.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const [axePath, email, outPath, shots] = process.argv.slice(2);
const ROUTES = [
  '/overview',
  '/invoices',
  '/contacts/customers',
  '/inventory/products',
  '/accounting/journal-entries',
  '/accounting/reconciliation',
  '/accounting/treasury',
  '/purchasing/orders',
  '/documents',
  '/approvals',
  '#settings/users',
  '#settings/company',
];

/** Qué controles quedan fuera de la ventana sin poder desplazarse hasta ellos, y cuánto se desborda la página. */
function measure() {
  const W = document.documentElement.clientWidth;
  const scrollable = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (
        /(auto|scroll)/.test(s.overflowX) &&
        p.scrollWidth > p.clientWidth + 1
      )
        return true;
    }
    return false;
  };
  const controls = [
    ...document.querySelectorAll(
      'button, a[href], input, select, textarea, [role="button"], [role="tab"]',
    ),
  ].filter(
    (el) =>
      el.checkVisibility?.({ checkVisibilityCSS: true, checkOpacity: true }) &&
      el.getBoundingClientRect().width > 0,
  );
  const lost = controls.filter((el) => {
    const b = el.getBoundingClientRect();
    return (b.right > W + 2 || b.left < -2) && !scrollable(el);
  });
  const content = document.querySelector(
    '.dv-content-container, main, .sm-content',
  );
  return {
    ancho: W,
    desborde_de_pagina: Math.max(0, document.documentElement.scrollWidth - W),
    controles: controls.length,
    fuera_de_la_ventana: lost.length,
    ejemplos: lost
      .slice(0, 6)
      .map((el) =>
        (el.innerText || el.getAttribute('aria-label') || el.tagName)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 40),
      ),
    ancho_del_contenido: content
      ? Math.round(content.getBoundingClientRect().width)
      : null,
  };
}
(async () => {
  const browser = await chromium.launch();
  const result = { telefono_390: [], reflujo_320: [], oscuro: [] };
  const first = await openAs(browser, email, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const state = await first.context.storageState();
  const visit = async (page, r) => {
    await page.goto(
      r.startsWith('#') ? `${first.base}/overview${r}` : first.base + r,
    );
    await page
      .waitForLoadState('networkidle', { timeout: 8000 })
      .catch(() => {});
    await page.waitForTimeout(700);
    if (/\/auth\//.test(page.url())) throw new Error('SIN_SESION');
  };
  const small = async (width, height, key) => {
    const context = await browser.newContext({
      storageState: state,
      viewport: { width, height },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      locale: 'es-DO',
    });
    const page = await context.newPage();
    for (const r of ROUTES) {
      try {
        await visit(page, r);
        result[key].push({ ruta: r, ...(await page.evaluate(measure)) });
        if (shots && width === 390)
          await page.screenshot({
            path: path.join(shots, `tel-${r.replace(/[^a-z]+/g, '-')}.jpg`),
            type: 'jpeg',
            quality: 70,
          });
      } catch (e) {
        result[key].push({ ruta: r, error: String(e).slice(0, 140) });
      }
    }
    await context.close();
  };
  const dark = async () => {
    const context = await browser.newContext({
      storageState: state,
      viewport: { width: 1500, height: 900 },
      colorScheme: 'dark',
      locale: 'es-DO',
    });
    const page = await context.newPage();
    for (const r of ROUTES) {
      try {
        await visit(page, r);
        const isDark = await page.evaluate(() => {
          const c = getComputedStyle(document.body)
            .backgroundColor.match(/\d+/g)
            .map(Number);
          return (c[0] + c[1] + c[2]) / 3 < 90;
        });
        if (!isDark) {
          await page
            .locator('app-theme-toggle button')
            .first()
            .click({ timeout: 5000 })
            .catch(() => {});
          await page.waitForTimeout(500);
        }
        await page.addScriptTag({ path: axePath });
        const violations = await page.evaluate(async () => {
          const o = await window.axe.run(document, {
            runOnly: ['color-contrast'],
          });
          return o.violations.flatMap((v) =>
            v.nodes.map((n) => ({
              en: n.target.join(' ').slice(0, 110),
              ...(({
                fgColor,
                bgColor,
                contrastRatio,
                expectedContrastRatio,
              }) => ({
                fgColor,
                bgColor,
                contrastRatio,
                expectedContrastRatio,
              }))(n.any[0]?.data ?? {}),
            })),
          );
        });
        const nowDark = await page.evaluate(
          () => getComputedStyle(document.body).backgroundColor,
        );
        result.oscuro.push({
          ruta: r,
          fondo: nowDark,
          fallos_de_contraste: violations.length,
          ejemplos: violations.slice(0, 8),
        });
        if (shots)
          await page.screenshot({
            path: path.join(shots, `osc-${r.replace(/[^a-z]+/g, '-')}.jpg`),
            type: 'jpeg',
            quality: 65,
          });
      } catch (e) {
        result.oscuro.push({ ruta: r, error: String(e).slice(0, 140) });
      }
    }
    await context.close();
  };
  await Promise.all([
    small(390, 844, 'telefono_390'),
    small(320, 640, 'reflujo_320'),
    dark(),
  ]);
  await browser.close();
  fs.writeFileSync(outPath, JSON.stringify(result, null, 1));
  for (const k of ['telefono_390', 'reflujo_320']) {
    console.log('==', k);
    for (const x of result[k])
      console.log(
        '  ',
        x.ruta,
        x.error ??
          `desborde ${x.desborde_de_pagina} px · fuera ${x.fuera_de_la_ventana}/${x.controles} · contenido ${x.ancho_del_contenido} px ${x.ejemplos.join(' | ')}`,
      );
  }
  console.log('== oscuro');
  for (const x of result.oscuro)
    console.log(
      '  ',
      x.ruta,
      x.error ?? `${x.fondo} · ${x.fallos_de_contraste} fallos`,
      x.ejemplos
        ?.slice(0, 2)
        .map(
          (e) => `${e.contrastRatio} (pide ${e.expectedContrastRatio}) ${e.en}`,
        )
        .join(' | ') ?? '',
    );
})();
