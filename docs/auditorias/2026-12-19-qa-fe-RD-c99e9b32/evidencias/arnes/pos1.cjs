const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-DO', timezoneId: 'America/Santo_Domingo' });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  await p.goto('http://localhost:4300/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  await p.screenshot({ path: 'shots/50a-pos-inicio.png' });
  console.log('URL', p.url());
  console.log((await p.locator('body').innerText()).slice(0, 800));
  const ctrls = await p.locator('input:visible,button:visible').evaluateAll(els => els.map(e => e.tagName + ':' + (e.type||'') + ':' + (e.getAttribute('formcontrolname')||e.name||e.id||'') + ':' + (e.innerText||e.placeholder||'').trim().slice(0,40)));
  console.log(JSON.stringify(ctrls));
  console.log('ERRS', JSON.stringify(errs.slice(0,5)));
  await ctx.storageState({ path: 'pos-state.json' });
  await b.close();
})();
