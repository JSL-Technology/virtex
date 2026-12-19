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
const cases = [
  { cust: 'Acme Imports LLC', type: 'E46', cur: 'USD', price: 750, qty: 3, treat: 'ZERO_RATED', pm: 'BANK_TRANSFER', shot: '45a-e46-tasa-cero' },
  { cust: 'Zona Franca Beta SRL', type: 'E44', qty: 1, treat: 'EXEMPT', pm: 'CREDIT', shot: '45b-e44-exento' },
];
for (const c of cases) {
  const before = resps.length;
  await p.goto('http://localhost:4200/e/virtex-dev/invoices/new', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  await pickCustomer(c.cust);
  if (c.cur) { await p.locator('#currencyCode').selectOption(c.cur); await p.waitForTimeout(1200); }
  await addLine(0, 'Laptop QA 14', c.qty, c.price);
  await p.locator('select[formcontrolname=taxTreatment]').first().selectOption(c.treat);
  await p.waitForTimeout(800);
  await p.getByText('Fiscal y cobro', { exact: true }).first().click(); await p.waitForTimeout(500);
  await p.locator('#fiscalDocumentType').selectOption(c.type);
  await p.locator('#paymentMethod').selectOption(c.pm);
  await p.getByText('Contenido', { exact: true }).first().click(); await p.waitForTimeout(600);
  const tt = await p.locator('#main-content').innerText(); const k = tt.indexOf('Subtotal'); console.log(c.type, 'totals:', tt.slice(k, k+90).replace(/\n/g,' '));
  await p.getByRole('button', { name: 'Emitir factura' }).click();
  await p.waitForTimeout(5000);
  console.log('  TOASTS', JSON.stringify(await toasts()), p.url());
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
  await p.getByText('Documento electrónico (DGII e-CF)').first().scrollIntoViewIfNeeded().catch(()=>{});
  await shot(p, c.shot);
  const t3 = await p.locator('#main-content').innerText(); const q = t3.indexOf('e-NCF:'); console.log('  ', t3.slice(q, q+30).replace(/\n/g,' '), '|', t3.slice(t3.indexOf('Estado ante DGII'), t3.indexOf('Estado ante DGII')+120).replace(/\n/g,' '));
}
