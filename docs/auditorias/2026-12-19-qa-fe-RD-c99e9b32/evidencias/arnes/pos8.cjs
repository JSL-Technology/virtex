const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-DO', timezoneId: 'America/Santo_Domingo', storageState: 'pos-state.json' });
  const p = await ctx.newPage();
  const api = [];
  p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST'].includes(r.request().method()) && !u.includes('offline-numbers')) { let t=''; try{t=(await r.text()).slice(0,600)}catch{}; api.push(r.status()+' '+u.replace('http://localhost:3000','')+' => '+t); } });
  await p.goto('http://localhost:4300/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  if (p.url().includes('/login')) {
    await p.locator('input[type=email]').fill('dev@virtex.local');
    await p.locator('input[type=password]').fill(process.env.QA_SEED_PASSWORD);
    await p.getByRole('button', { name: 'Iniciar sesión' }).click();
    await p.waitForTimeout(3500);
    console.log('after login URL', p.url());
    const t = (await p.locator('body').innerText()).slice(0, 600); console.log('AFTER LOGIN', t.replace(/\n/g, ' | '));
    await p.screenshot({ path: 'shots/_pos-after-login.png' });
  }
  await p.getByRole('button', { name: /^Agregar Servicio de consultoría/ }).click(); await p.waitForTimeout(500);
  const tax = p.locator('input[placeholder^="Identificación fiscal"]');
  await tax.fill('131123456'); await tax.blur(); await p.waitForTimeout(800);
  await p.locator('input[placeholder="Consumidor final"]').fill('Empresa con RNC inválido');
  await p.getByRole('button', { name: /^Cobrar/ }).click(); await p.waitForTimeout(1000);
  await p.screenshot({ path: 'shots/75a-pos-rnc-invalido-cobrar.png' });
  await p.getByRole('button', { name: /^Confirmar cobro/ }).click().catch(e => console.log('no confirmar', e.message.split('\n')[0]));
  await p.waitForTimeout(4000);
  const body = await p.locator('body').innerText(); const i = body.indexOf('Venta registrada'); console.log('RESULT', (i >= 0 ? body.slice(i, i + 400) : body.slice(0, 900)).replace(/\n/g, ' | '));
  await p.screenshot({ path: 'shots/75b-pos-rnc-invalido-resultado.png' });
  console.log('API', JSON.stringify(api, null, 1).slice(0, 2500));
  await ctx.storageState({ path: 'pos-state.json' });
  await b.close();
})();
