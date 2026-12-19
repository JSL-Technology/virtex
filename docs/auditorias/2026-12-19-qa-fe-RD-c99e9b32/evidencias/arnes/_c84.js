const resps = [];
p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH','DELETE'].includes(r.request().method()) && !u.includes('/me/workspace')) { let b=''; try{b=(await r.text()).slice(0,1500)}catch{}; resps.push(`${r.status()} ${r.request().method()} ${u.replace('http://localhost:3000','')} ${(r.request().postData()||'').slice(0,1500)} => ${b}`);} });
const toasts = async () => [...new Set((await p.locator('[role=alert], [role=status]').allInnerTexts()).map(t=>t.trim()).filter(t=>t && !t.startsWith('Virtex Dev')))];
async function pickCustomer(name) {
  const c = p.locator('#customerId');
  await c.click(); await c.fill(name.slice(0, 8));
  await p.waitForTimeout(1200);
  await p.getByRole('option', { name: new RegExp(name) }).first().click();
  await p.waitForTimeout(800);
}
async function addLine(idx, product, qty, price) {
  const rows = p.locator('input[aria-label="Artículo"]');
  while (await rows.count() <= idx) { await p.getByRole('button', { name: '+ Agregar línea' }).click(); await p.waitForTimeout(400); }
  const a = rows.nth(idx);
  await a.click(); await a.fill(product.slice(0, 6));
  await p.waitForTimeout(1200);
  await p.getByRole('option', { name: new RegExp(product.replace(/[()]/g, '.')) }).first().click();
  await p.waitForTimeout(600);
  if (qty) await p.locator('input[formcontrolname=quantity]').nth(idx).fill(String(qty));
  if (price) await p.locator('input[formcontrolname=unitPrice]').nth(idx).fill(String(price));
  await p.locator('input[formcontrolname=quantity]').nth(idx).press('Tab');
  await p.waitForTimeout(400);
}
async function dumpCtrls(scope) {
  return await (scope || p.locator('#main-content')).locator('input:visible,select:visible,textarea:visible').evaluateAll(els => els.map(e => ({id:e.id, fc:e.getAttribute('formcontrolname'), type:e.type, val:e.value, lab:(e.labels&&e.labels[0]?e.labels[0].innerText:'').trim().slice(0,60), opts: e.tagName==='SELECT' ? [...e.options].map(o=>o.value+'='+o.text).slice(0,25) : undefined})));
}
await p.goto('http://localhost:4200/e/virtex-dev/invoices/new', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
await pickCustomer('Comercial Alfa SRL');
await addLine(0, 'Servicio de consultoría', 2);
await p.getByText('Fiscal y cobro', { exact: true }).first().click();
await p.waitForTimeout(800);
await p.locator('#paymentMethod').selectOption('CREDIT');
await p.waitForTimeout(400);
await p.getByRole('button', { name: 'Emitir factura' }).click();
await p.waitForTimeout(2000);
const dl = await p.getByRole('dialog').allInnerTexts();
if (dl.length) { const conf = p.getByRole('dialog').last().getByRole('button', { name: /Emitir|Confirmar|Sí/ }).first(); if (await conf.count()) { await conf.click(); await p.waitForTimeout(6000); } }
console.log('URL', p.url());
console.log('TOASTS', JSON.stringify(await toasts()));
const t = await p.locator('#main-content').innerText(); const i = t.indexOf('Documento electrónico'); console.log(t.slice(i, i + 1500));
await shot(p, '72a-e31-durante-caida-dgii');
console.log('RESPS', JSON.stringify(resps.map(x => x.slice(0, 400)), null, 1).slice(0, 2500));
