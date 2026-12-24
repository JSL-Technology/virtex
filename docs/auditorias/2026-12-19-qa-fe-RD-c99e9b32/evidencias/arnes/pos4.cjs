const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-DO', timezoneId: 'America/Santo_Domingo', storageState: 'pos-state.json' });
  const p = await ctx.newPage();
  const errs = [], api = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH'].includes(r.request().method())) { let t=''; try{t=(await r.text()).slice(0,700)}catch{}; api.push(r.status()+' '+u.replace('http://localhost:3000','')+' '+(r.request().postData()||'').slice(0,200)+' => '+t); } });
  await p.goto('http://localhost:4300/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  let body = await p.locator('body').innerText();
  if (!body.includes('Cobrar RD$1,016.00')) {
    await p.getByRole('button', { name: /^Agregar Arroz selecto/ }).click(); await p.waitForTimeout(300);
    await p.getByRole('button', { name: /^Agregar Arroz selecto/ }).click(); await p.waitForTimeout(300);
    await p.getByRole('button', { name: /^Agregar Yogur natural/ }).click(); await p.waitForTimeout(600);
  }
  await p.getByRole('button', { name: /^Cobrar/ }).click();
  await p.waitForTimeout(1500);
  await p.screenshot({ path: 'shots/52a-pos-cobro.png' });
  body = await p.locator('body').innerText(); const i = body.lastIndexOf('Cobrar'); console.log(body.slice(Math.max(0,i-900), i+300));
  const btns = (await p.getByRole('button').allInnerTexts()).map(x=>x.trim().replace(/\s+/g,' ')).filter(Boolean);
  console.log('BTNS', JSON.stringify(btns.slice(-14)));
  const ctrls = await p.locator('input:visible').evaluateAll(els => els.map(e => (e.type||'') + ':' + (e.getAttribute('aria-label')||e.placeholder||'') + ':' + e.value));
  console.log('INPUTS', JSON.stringify(ctrls));
  await ctx.storageState({ path: 'pos-state.json' });
  await b.close();
})();
