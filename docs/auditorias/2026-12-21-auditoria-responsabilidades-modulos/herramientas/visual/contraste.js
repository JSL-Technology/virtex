/** Contraste real (WCAG 1.4.3) del texto visible en claro y en oscuro, con los colores que pinta el navegador. */
const { chromium } = require('playwright');
const fs = require('fs');
const { openAs } = require('./sesion');
const [axePath, email, outPath] = process.argv.slice(2);
const ROUTES = [
  '/overview',
  '/invoices',
  '/contacts/customers',
  '/accounting/journal-entries',
  '/accounting/chart-of-accounts',
  '/accounting/periods',
  '/purchasing/orders',
  '#settings/users',
];
function contrast() {
  const parse = (c) => {
    const m = c.match(/[\d.]+/g).map(Number);
    return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 };
  };
  const over = (f, b) => ({
    r: f.r * f.a + b.r * (1 - f.a),
    g: f.g * f.a + b.g * (1 - f.a),
    b: f.b * f.a + b.b * (1 - f.a),
    a: 1,
  });
  const lum = (c) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const out = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent.trim();
    const el = walker.currentNode.parentElement;
    if (
      !text ||
      !el ||
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
      el.closest('[aria-hidden="true"], svg, :disabled, [aria-disabled="true"]')
    )
      continue;
    const box = el.getBoundingClientRect();
    if (
      !box.width ||
      box.right < 0 ||
      box.bottom < 0 ||
      box.top > innerHeight ||
      box.left > innerWidth
    )
      continue;
    const chain = [];
    let image = false;
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.backgroundImage !== 'none') image = true;
      const c = parse(s.backgroundColor);
      if (c.a) chain.push(c);
      if (c.a === 1) break;
    }
    if (image) continue;
    let bg =
      chain.length && chain[chain.length - 1].a === 1
        ? chain.pop()
        : { r: 255, g: 255, b: 255, a: 1 };
    while (chain.length) bg = over(chain.pop(), bg);
    const style = getComputedStyle(el);
    const fg = over(parse(style.color), bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(style.fontSize);
    const large =
      size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    if (ratio < need - 0.01) {
      const key = `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}|${style.color}|${ratio.toFixed(2)}`;
      const o = out.get(key) ?? {
        elemento: key.split('|')[0],
        color: style.color,
        fondo: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
        contraste: Number(ratio.toFixed(2)),
        pide: need,
        veces: 0,
        ejemplos: [],
      };
      o.veces++;
      if (o.ejemplos.length < 3) o.ejemplos.push(text.slice(0, 40));
      out.set(key, o);
    }
  }
  return [...out.values()].sort((x, y) => x.contraste - y.contraste);
}
(async () => {
  const browser = await chromium.launch();
  const first = await openAs(browser, email, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const state = await first.context.storageState();
  const result = {};
  await Promise.all(
    ['light', 'dark'].map(async (scheme) => {
      const context = await browser.newContext({
        storageState: state,
        viewport: { width: 1500, height: 900 },
        colorScheme: scheme,
        locale: 'es-DO',
      });
      await context.addInitScript(() => {
        const s = document.createElement('style');
        s.textContent = '*{transition:none!important;animation:none!important}';
        document.addEventListener('DOMContentLoaded', () =>
          document.head.append(s),
        );
      });
      const page = await context.newPage();
      result[scheme] = [];
      for (const r of ROUTES) {
        await page.goto(
          r.startsWith('#') ? `${first.base}/overview${r}` : first.base + r,
        );
        await page
          .waitForLoadState('networkidle', { timeout: 8000 })
          .catch(() => {});
        await page.waitForTimeout(600);
        if (/\/auth\//.test(page.url())) throw new Error('SIN_SESION');
        const isDark = () =>
          page.evaluate(() => {
            const c = getComputedStyle(document.body)
              .backgroundColor.match(/\d+/g)
              .map(Number);
            return c[0] < 90;
          });
        if ((await isDark()) !== (scheme === 'dark')) {
          await page
            .locator('app-theme-toggle button')
            .first()
            .click({ force: true });
          await page.waitForTimeout(500);
        }
        await page.mouse.move(750, 890);
        await page.addScriptTag({ path: axePath });
        const axe = await page.evaluate(async () => {
          const o = await window.axe.run(document, {
            runOnly: ['color-contrast'],
          });
          return {
            fallos: o.violations.reduce((n, v) => n + v.nodes.length, 0),
            sin_decidir: o.incomplete.reduce((n, v) => n + v.nodes.length, 0),
          };
        });
        result[scheme].push({
          ruta: r,
          oscuro: await isDark(),
          axe,
          propios: await page.evaluate(contrast),
        });
      }
      await context.close();
    }),
  );
  await first.save();
  await browser.close();
  fs.writeFileSync(outPath, JSON.stringify(result, null, 1));
  for (const k of Object.keys(result)) {
    console.log('==', k);
    for (const x of result[k]) {
      console.log(
        '  ',
        x.ruta,
        x.oscuro ? 'oscuro' : 'claro',
        `axe ${x.axe.fallos} fallos, ${x.axe.sin_decidir} sin decidir · medidos ${x.propios.reduce((n, p) => n + p.veces, 0)}`,
      );
      x.propios
        .slice(0, 5)
        .forEach((p) =>
          console.log(
            '       ',
            p.contraste,
            'pide',
            p.pide,
            p.elemento.slice(0, 50),
            p.color,
            'sobre',
            p.fondo,
            '×' + p.veces,
            p.ejemplos.join(' | '),
          ),
        );
    }
  }
})();
