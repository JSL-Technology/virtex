const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'es-DO', timezoneId: 'America/Santo_Domingo', storageState: 'pos-state.json' });
  const p = await ctx.newPage();
  await p.goto('http://localhost:4300/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  console.log('URL', p.url());
  console.log((await p.locator('body').innerText()).slice(0, 800));
  await p.screenshot({ path: 'shots/_pos-now.png' });
  await b.close();
})();
