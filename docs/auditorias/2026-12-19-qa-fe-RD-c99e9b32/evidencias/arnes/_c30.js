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
await addLine(0, 'Laptop QA 14', 2);
await addLine(1, 'Servicio de consultoría', 3);
await p.getByText('Fiscal y cobro', { exact: true }).first().click();
await p.waitForTimeout(800);
await p.locator('#paymentMethod').selectOption('CREDIT');
await p.waitForTimeout(400);
const t0 = Date.now();
await p.getByRole('button', { name: 'Emitir factura' }).click();
await p.waitForTimeout(2000);
await shot(p, '30a-emitir-e31-click');
const dl = await p.getByRole('dialog').allInnerTexts();
console.log('DIALOGS', JSON.stringify(dl.map(x=>x.slice(0,800))));
if (dl.length) {
  const b = (await p.getByRole('dialog').last().getByRole('button').allInnerTexts()).map(x=>x.trim());
  console.log('DLG BTNS', JSON.stringify(b));
  const conf = p.getByRole('dialog').last().getByRole('button', { name: /Emitir|Confirmar|Sí/ }).first();
  if (await conf.count()) { await conf.click(); await p.waitForTimeout(4000); }
}
console.log('ms', Date.now() - t0, 'URL', p.url());
await shot(p, '30b-e31-emitida');
console.log('TOASTS', JSON.stringify(await toasts()));
console.log((await p.locator('#main-content').innerText()).slice(0, 3500));
console.log('RESPS', JSON.stringify(resps.map(x=>x.slice(0,1200)), null, 1));
