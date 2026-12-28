/**
 * V-34 · Los enlaces de los correos y las vueltas del proveedor de pagos, abiertos en un navegador real con la
 * sesión iniciada. El código es inventado: el servidor lo rechaza, y lo que se mira es si la pantalla lo entrega.
 *   QA_PASSWORD=… node correcciones/enlaces-de-correo.js
 */
const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('../sesion');
const { company, SHOTS } = require('../comun');

const OWNER = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const LINKS = {
  'confirmar el correo nuevo': ['/settings/my-profile#email_change_token=QA-codigo-inventado', /email-change/],
  'volver de pagar': ['/settings/billing?session_id=QA-sesion-inventada', /payment|billing|subscription/],
  'volver de cambiar de plan': ['/settings/billing?plan_change=confirmed', /reconcile/],
  'verificar la identidad fuera': ['/overview?step_up=failed#settings/account-security', /account|security|sessions/],
};

(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, OWNER, { password: process.env.QA_PASSWORD, deviceScaleFactor: 2 });
  const origin = new URL(s.base).origin;
  for (const [what, [link, expected]] of Object.entries(LINKS)) {
    const page = await s.context.newPage();
    const asked = [];
    page.on('request', (r) => {
      const at = new URL(r.url()).pathname.replace('/api/v1', '');
      if (r.method() === 'POST' && expected.test(at)) asked.push(`${r.method()} ${at}`);
    });
    await page.goto(origin + link);
    await page.waitForSelector('nav.rail', { timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(800);
    const title = await page.locator('app-settings-modal h1, app-settings-modal h2').filter({ visible: true }).allInnerTexts().catch(() => []);
    const said = await page.locator('.toast-item').allInnerTexts().catch(() => []);
    await page.screenshot({ path: path.join(SHOTS, `c-v34-correo-${Object.keys(LINKS).indexOf(what)}.png`) });
    console.log(JSON.stringify({ what, entrega: asked, ajustes: title.slice(0, 2), dice: said.map((t) => t.replace(/\s+/g, ' ')), queda: page.url().replace(s.base, '').replace(origin, '') }));
    await page.close();
  }
  await s.save();
  await browser.close();
})();
