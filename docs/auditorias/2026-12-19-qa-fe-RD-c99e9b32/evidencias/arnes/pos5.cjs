const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-DO', timezoneId: 'America/Santo_Domingo', storageState: 'pos-state.json' });
  const p = await ctx.newPage();
  const api = [];
  p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH'].includes(r.request().method())) { let t=''; try{t=(await r.text()).slice(0,900)}catch{}; api.push(r.status()+' '+u.replace('http://localhost:3000','')+' => '+t); } });
  await p.goto('http://localhost:4300/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  if (await p.getByRole('button', { name: /^Cobrar/ }).isDisabled()) {
    await p.getByRole('button', { name: /^Agregar Arroz selecto/ }).click(); await p.waitForTimeout(300);
    await p.getByRole('button', { name: /^Agregar Arroz selecto/ }).click(); await p.waitForTimeout(300);
    await p.getByRole('button', { name: /^Agregar Yogur natural/ }).click(); await p.waitForTimeout(600);
  }
  await p.getByRole('button', { name: /^Cobrar/ }).click(); await p.waitForTimeout(1000);
  await p.getByRole('button', { name: 'RD$1,020.00' }).click(); await p.waitForTimeout(300);
  const t0 = Date.now();
  await p.getByRole('button', { name: /^Confirmar cobro/ }).click();
  await p.waitForTimeout(4000);
  console.log('ms', Date.now()-t0);
  await p.screenshot({ path: 'shots/52b-pos-venta-hecha.png' });
  const body = await p.locator('body').innerText(); const i = body.indexOf('Pedido actual'); console.log(body.slice(i, i+1500));
  console.log('API', JSON.stringify(api.map(x=>x.slice(0,900)), null, 1));
  await ctx.storageState({ path: 'pos-state.json' });
  await b.close();
})();
