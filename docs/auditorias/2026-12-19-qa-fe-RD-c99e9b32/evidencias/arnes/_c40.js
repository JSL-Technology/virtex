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
  { cust: 'Zona Franca Beta SRL', type: 'E44', lines: [['Laptop QA 14', 1]], shot: '40a-e44' },
  { cust: 'Ministerio de Pruebas', type: 'E45', lines: [['Servicio de consultoría', 10]], shot: '40b-e45' },
  { cust: 'Acme Imports LLC', type: 'E46', lines: [['Laptop QA 14', 3]], shot: '40c-e46', currency: 'USD' },
];
for (const c of cases) {
  const before = resps.length;
  await p.goto('http://localhost:4200/e/virtex-dev/invoices/new', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  await pickCustomer(c.cust);
  if (c.currency) { await p.locator('#currencyCode').selectOption(c.currency); await p.waitForTimeout(1200); }
  for (let i = 0; i < c.lines.length; i++) await addLine(i, c.lines[i][0], c.lines[i][1], c.currency ? 750 : undefined);
  await p.getByText('Fiscal y cobro', { exact: true }).first().click();
  await p.waitForTimeout(600);
  const opts = await p.locator('#fiscalDocumentType option').allInnerTexts();
  console.log(c.type, 'auto=', await p.locator('#fiscalDocumentType option:checked').innerText(), '| opts=', JSON.stringify(opts.map(o=>o.slice(0,4))));
  await p.locator('#fiscalDocumentType').selectOption(c.type).catch(e=>console.log('select err', e.message.split('\n')[0]));
  await p.locator('#paymentMethod').selectOption('CREDIT');
  await p.waitForTimeout(800);
  await shot(p, c.shot + '-fiscal');
  const ct = await p.getByText('Contenido', { exact: true }).first().click().catch(()=>{});
  await p.waitForTimeout(500);
  const tt = await p.locator('#main-content').innerText(); const k = tt.indexOf('Subtotal'); console.log('   totals', tt.slice(k, k+90).replace(/\n/g,' '));
  await p.getByRole('button', { name: 'Emitir factura' }).click();
  await p.waitForTimeout(4000);
  console.log('   TOASTS', JSON.stringify(await toasts()), p.url());
  const created = resps.slice(before).filter(x=>x.includes('POST /api/v1/invoices ')).pop();
  console.log('   API', created ? created.slice(0, 260) + ' ... ' + (created.match(/=> (.{0,200})/)||[])[1] : JSON.stringify(resps.slice(before).filter(x=>!x.includes('preview') && !x.includes('price-lists')).map(x=>x.slice(0,600))));
  await shot(p, c.shot + '-resultado');
}
