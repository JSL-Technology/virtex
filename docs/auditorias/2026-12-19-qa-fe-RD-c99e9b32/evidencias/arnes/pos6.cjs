const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-DO', timezoneId: 'America/Santo_Domingo', storageState: 'pos-state.json' });
  const p = await ctx.newPage();
  await p.goto('http://localhost:4300/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  await p.getByRole('button', { name: /Ventas del turno/ }).click();
  await p.waitForTimeout(2000);
  await p.screenshot({ path: 'shots/53a-pos-ventas-turno.png' });
  const body = await p.locator('body').innerText(); const i = body.indexOf('Ventas del turno', 200); console.log(body.slice(i, i+900));
  const btns = (await p.getByRole('button').allInnerTexts()).map(x=>x.trim().replace(/\s+/g,' ')).filter(Boolean);
  console.log('BTNS', JSON.stringify(btns.slice(-12)));
  await b.close();
})();
