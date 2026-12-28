/** Propietario: cada entrada del menú que se ve, ¿abre? Pulsa la entrada del menú (no la URL) y anota las que acaban en «Acceso denegado». */
const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('./sesion');
const [email, dir, ...targets] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, email, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const p = s.page;
  let i = 0;
  for (const t of targets) {
    const [module, label] = t.split('>');
    await p.goto(`${s.base}/overview`);
    await p.waitForSelector('nav.rail');
    await p.waitForTimeout(700);
    await p.locator(`nav.rail button[title="${module}"]`).click();
    await p.waitForTimeout(500);
    const entry = p
      .locator('nav.sidebar a.menu-item', { hasText: label })
      .first();
    const seen = (await entry.count()) ? await entry.isVisible() : false;
    if (!seen) {
      console.log(`${module} › ${label}: NO está en el menú`);
      continue;
    }
    await entry.scrollIntoViewIfNeeded();
    await entry.click();
    await p.waitForTimeout(1800);
    const text = (await p.locator('body').innerText()).replace(/\s+/g, ' ');
    const where = p.url().replace(/.*\/e\/[^/]+/, '');
    console.log(
      `${module} › ${label}: visible en el menú → ${where} · ${/Acceso denegado/.test(text) ? 'ACCESO DENEGADO' : 'abre'} · ${(text.match(/Acceso denegado.{0,400}/) ?? [''])[0]}`,
    );
    await p.screenshot({
      path: path.join(dir, `menu-${++i}.jpg`),
      type: 'jpeg',
      quality: 78,
    });
  }
  await s.save();
  await browser.close();
})();
