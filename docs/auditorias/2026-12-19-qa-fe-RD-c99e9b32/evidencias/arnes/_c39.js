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
await p.goto('http://localhost:4200/e/virtex-dev/invoices/6ad672af-ba90-4818-8f19-986802ac3ebc', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
await p.getByRole('button', { name: 'Nota de débito', exact: true }).first().click();
await p.waitForTimeout(1500);
const m = p.locator('#main-content');
await m.locator('select:visible').first().selectOption('ADDITIONAL_CHARGES');
await m.locator('textarea:visible').first().fill('Flete de entrega a domicilio');
// line: description text, qty, price
const texts = m.locator('input[type=text]:visible');
await texts.last().fill('Flete de entrega');
const nums = m.locator('input[type=number]:visible');
await nums.nth(0).fill('1');
await nums.nth(1).fill('1500');
await p.waitForTimeout(600);
await p.getByText(/Emitir nota de débito/).first().scrollIntoViewIfNeeded();
await shot(p, '39a-nd-llena');
await p.getByRole('button', { name: 'Emitir nota de débito' }).click();
await p.waitForTimeout(4000);
console.log('TOASTS', JSON.stringify(await toasts()));
await shot(p, '39b-nd-emitida');
const last = resps.filter(x=>/debit/i.test(x)).pop(); console.log('API', last ? last.slice(0, 1200) : JSON.stringify(resps.map(x=>x.slice(0,300))));
