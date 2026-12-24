/** Lo que el menú enseña de verdad a una persona, módulo por módulo, y si cada entrada con función de plan aparece bloqueada. */
const { chromium } = require('playwright');
const { openAs } = require('./sesion');
const [email, shot] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, email, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const p = s.page;
  await p.waitForTimeout(1200);
  for (const title of await p
    .locator('nav.rail button[title]')
    .evaluateAll((l) => l.map((b) => b.title))) {
    await p.locator(`nav.rail button[title="${title}"]`).click();
    await p.waitForTimeout(600);
    const items = await p
      .locator(
        'nav.sidebar .menu-item, nav.sidebar [class*="menu"] a, nav.sidebar [class*="menu"] button',
      )
      .evaluateAll((l) =>
        [...new Set(l)].map(
          (a) =>
            `${a.tagName.toLowerCase()}${a.classList.contains('locked') || a.getAttribute('aria-disabled') === 'true' ? '🔒' : ''}:${a.innerText.replace(/\s+/g, ' ').trim()}${a.title ? ` [${a.title}]` : ''}`,
        ),
      );
    console.log(`${title} (${items.length}): ${items.join(' | ')}`);
    if (title === 'Tesorería' && shot)
      await p.screenshot({ path: shot, type: 'jpeg', quality: 80 });
  }
  await browser.close();
})();
