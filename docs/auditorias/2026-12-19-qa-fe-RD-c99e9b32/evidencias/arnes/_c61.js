async function apOpen(vendorRe, vendorText) {
  await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/new', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1500);
  await p.locator('#vendorId').click();
  await p.locator('#vendorId').fill(vendorText);
  await p.waitForTimeout(1200);
  await p.getByRole('option', { name: vendorRe }).click();
  await p.waitForTimeout(800);
}
async function apLine(i, desc, qty, price, nature, acctText) {
  const rows = p.locator('[formcontrolname="product"]');
  await rows.nth(i).fill(desc);
  const q = p.locator('[formcontrolname="quantity"]').nth(i); await q.fill(String(qty));
  const pr = p.locator('[formcontrolname="unitPrice"]').nth(i); await pr.fill(String(price)); await pr.blur();
  if (nature) { await p.getByLabel('Bien o servicio').nth(i).selectOption(nature).catch(async () => { await p.locator('[formcontrolname="nature"]').nth(i).selectOption(nature); }); }
  if (acctText) {
    const a = p.getByLabel('Cuenta de gasto').nth(i); await a.click(); await a.fill(acctText); await p.waitForTimeout(1000);
    const o = await p.getByRole('option').allInnerTexts(); console.log('ACCT OPTS', JSON.stringify(o.filter(x => !/·|—|^Servicio$|^Bien$/.test(x)).slice(0, 12)));
    await p.getByRole('option', { name: new RegExp(acctText, 'i') }).first().click().catch(e => console.log('acct pick fail', e.message.split('\n')[0]));
  }
}
async function apVals() {
  const v = await p.locator('#main-content').locator('input:visible,select:visible').evaluateAll(els => els.filter(e => e.id && !['billDocument'].includes(e.id)).map(e => e.id + '=' + e.value));
  console.log('VALS', JSON.stringify(v));
  const t = await p.locator('#main-content').innerText(); const i = t.lastIndexOf('Subtotal'); console.log('TOT', t.slice(i, i + 300).replace(/\n/g, ' | '));
}
async function apAcct(i, text) { const a = p.getByLabel('Cuenta de gasto').nth(i); await a.click(); await a.fill(text); await p.waitForTimeout(900); await p.locator('[role=listbox]:visible [role=option]').first().click(); await p.waitForTimeout(300); }
async function apSel(id, v) { await p.locator('#' + id).selectOption(v); }
async function apNum(id, v) { const f = p.locator('#' + id); await f.fill(String(v)); await f.blur(); }
const apResps = [];
p.on('response', async (r) => { const u = r.url(); if (/accounts-payable|vendor-bills/.test(u) && r.request().method() !== 'GET') { let b = ''; try { b = (await r.text()).slice(0, 1500); } catch {} apResps.push(r.status() + ' ' + r.request().method() + ' ' + u.replace('http://localhost:4200', '') + ' ' + b); } });
async function apSave(name) {
  await p.getByRole('button', { name: 'Guardar factura' }).click();
  await p.waitForTimeout(3000);
  console.log('URL', p.url());
  console.log('RESPS', JSON.stringify(apResps, null, 1).slice(0, 3000));
  const toasts = await p.locator('[role=alert], [role=status], .toast, vx-toast').allInnerTexts().catch(() => []); console.log('TOASTS', JSON.stringify(toasts.filter(Boolean)).slice(0, 800));
  await shot(p, name);
}
await apOpen(/Cloud Services/, 'Cloud');
await p.locator('#supplierInvoiceNumber').fill('INV-2026-1201');
await p.locator('#currencyCode').selectOption('USD');
await p.waitForTimeout(800);
await p.locator('#paymentMethodCode').selectOption('03');
await apLine(0, 'Almacenamiento de datos en la nube (diciembre)', 1, 200, 'SERVICES');
await apAcct(0, 'Otros Gastos');
await p.getByRole('button', { name: 'Mostrar' }).click(); await p.waitForTimeout(500);
await apSel('fiscal-purchaseCategory', '02');
await apSel('fiscal-foreignServiceDetail', '24');
await apSel('fiscal-foreignWithholdingConcept', 'DIGITAL');
await apSel('fiscal-foreignPayeeKind', '2');
await apSel('fiscal-foreignRelatedParty', '0');
await apNum('incomeTaxWithheld', 30);
await p.waitForTimeout(800);
await apVals();
const ncf = await p.locator('#supplierFiscalNumber').count(); console.log('NCF field present', ncf);
await shot(p, '62c-ap-p3-exterior-retencion');
await apSave('62d-ap-p3-guardada');
const t = await p.locator('#main-content').innerText(); const k = t.indexOf('Información general'); console.log(t.slice(k, k + 1500));
