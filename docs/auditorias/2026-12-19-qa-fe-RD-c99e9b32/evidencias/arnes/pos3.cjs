const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-DO', timezoneId: 'America/Santo_Domingo', storageState: 'pos-state.json' });
  const p = await ctx.newPage();
  const errs = [], api = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH'].includes(r.request().method())) { let t=''; try{t=(await r.text()).slice(0,500)}catch{}; api.push(r.status()+' '+u.replace('http://localhost:3000','')+' '+(r.request().postData()||'').slice(0,300)+' => '+t); } });
  await p.goto('http://localhost:4300/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  if (await p.getByRole('button', { name: 'Abrir turno' }).count()) {
    await p.locator('input[type=number]').last().fill('5000');
    await p.getByRole('button', { name: 'Abrir turno' }).click();
    await p.waitForTimeout(2500);
  }
  await p.getByRole('button', { name: /^Agregar Arroz selecto/ }).click(); await p.waitForTimeout(400);
  await p.getByRole('button', { name: /^Agregar Arroz selecto/ }).click(); await p.waitForTimeout(400);
  await p.getByRole('button', { name: /^Agregar Yogur natural/ }).click(); await p.waitForTimeout(800);
  await p.screenshot({ path: 'shots/51a-pos-carrito.png' });
  const body = await p.locator('body').innerText(); const i = body.indexOf('Pedido actual'); console.log(body.slice(i, i+700));
  const btns = (await p.getByRole('button').allInnerTexts()).map(x=>x.trim().replace(/\s+/g,' ')).filter(Boolean);
  console.log('BTNS', JSON.stringify(btns.slice(-12)));
  console.log('API', JSON.stringify(api.map(x=>x.slice(0,300))));
  console.log('ERRS', JSON.stringify(errs.slice(0,5)));
  await ctx.storageState({ path: 'pos-state.json' });
  await b.close();
})();
