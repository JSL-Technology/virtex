/** ¿Cambian las funciones del plan que declara la sesión de una carga a otra? Pide /auth/session varias veces y recarga la aplicación. */
const { chromium } = require('playwright');
const { openAs } = require('./sesion');
const [email] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, email, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const p = s.page;
  const seen = [];
  p.on('response', async (r) => {
    if (/\/auth\/session/.test(r.url())) {
      const j = await r.json().catch(() => null);
      seen.push(j);
    }
  });
  for (let i = 0; i < 4; i++) {
    seen.length = 0;
    await p.goto(`${s.base}/overview`);
    await p.waitForSelector('nav.rail');
    await p.waitForTimeout(1500);
    const find = (o, path = '') => {
      if (!o || typeof o !== 'object') return [];
      return Object.entries(o).flatMap(([k, v]) =>
        /feature/i.test(k)
          ? [`${path}${k}=${JSON.stringify(v).slice(0, 220)}`]
          : find(v, `${path}${k}.`),
      );
    };
    const ai = await p
      .locator('button[title*="opilot"], button[aria-label*="opilot"]')
      .count();
    console.log(
      `carga ${i + 1}: respuestas de sesión ${seen.length}; copiloto en la barra: ${ai}; ${seen
        .map((j) => find(j).join(' ; '))
        .join(' || ')
        .slice(0, 700)}`,
    );
    await p.waitForTimeout(i === 1 ? 6000 : 200);
  }
  await browser.close();
})();
