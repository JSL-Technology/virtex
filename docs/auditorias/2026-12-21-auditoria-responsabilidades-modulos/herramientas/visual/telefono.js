/** Teléfono 390×844: qué controles de la barra superior no se pueden alcanzar y a dónde va el foco del teclado. */
const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('./sesion');
const [email, shots] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch();
  const first = await openAs(browser, email, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const state = await first.context.storageState();
  for (const width of [390, 768]) {
    const context = await browser.newContext({
      storageState: state,
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      locale: 'es-DO',
    });
    const page = await context.newPage();
    await page.goto(`${first.base}/overview`);
    await page.waitForSelector('app-status-bar');
    await page.waitForTimeout(2500);
    const lost = await page.evaluate(() => {
      const W = document.documentElement.clientWidth;
      return [...document.querySelectorAll('button, a[href], input')]
        .filter(
          (el) =>
            el.checkVisibility({
              checkVisibilityCSS: true,
              checkOpacity: true,
            }) &&
            el.getBoundingClientRect().width > 0 &&
            !el.closest('nav.rail, nav.sidebar, app-company-switcher'),
        )
        .map((el) => ({
          t: (
            el.getAttribute('aria-label') ||
            el.getAttribute('title') ||
            el.innerText ||
            el.placeholder ||
            el.tagName
          )
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 50),
          b: el.getBoundingClientRect(),
        }))
        .filter((x) => x.b.right > W + 2 || x.b.left < -2)
        .map(
          (x) => `${x.t} [${Math.round(x.b.left)}–${Math.round(x.b.right)}]`,
        );
    });
    console.log(
      `== ${width} px · fuera de la ventana y no en el menú plegado: ${lost.length}`,
    );
    lost.slice(0, 14).forEach((l) => console.log('   ', l));
    const header = await page.evaluate(() => {
      const h = document.querySelector('header');
      if (!h) return null;
      const s = getComputedStyle(h);
      return {
        clase: h.className,
        overflow: s.overflowX,
        ancho: h.clientWidth,
        contenido: h.scrollWidth,
      };
    });
    console.log('   cabecera', JSON.stringify(header));
    const focus = [];
    for (let i = 0; i < 26; i++) {
      await page.keyboard.press('Tab');
      focus.push(
        await page.evaluate(() => {
          const e = document.activeElement;
          const b = e.getBoundingClientRect();
          const W = document.documentElement.clientWidth;
          return {
            t: (
              e.getAttribute('aria-label') ||
              e.innerText ||
              e.placeholder ||
              e.tagName
            )
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 28),
            fuera: b.right <= 0 || b.left >= W,
          };
        }),
      );
    }
    const hidden = focus.filter((f) => f.fuera);
    console.log(
      `   Tab ×26: ${hidden.length} paradas invisibles → ${hidden
        .map((f) => f.t)
        .join(' · ')
        .slice(0, 330)}`,
    );
    await page.screenshot({
      path: path.join(shots, `tel-barra-${width}.jpg`),
      type: 'jpeg',
      quality: 80,
    });
    await context.close();
  }
  await first.save();
  await browser.close();
})();
