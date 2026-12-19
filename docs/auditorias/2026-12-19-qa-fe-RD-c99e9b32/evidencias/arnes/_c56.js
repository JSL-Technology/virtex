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
await apOpen(/Suministros Delta/, 'Suministros');
await p.locator('#supplierFiscalNumber').fill('B0100000123');
await p.locator('#supplierInvoiceNumber').fill('SD-4521');
await p.locator('#paymentMethodCode').selectOption('02');
await apLine(0, 'Resmas de papel carta', 10, 300, 'GOODS', 'papel');
await p.getByRole('button', { name: 'Mostrar' }).click(); await p.waitForTimeout(500);
await apVals();
await shot(p, '60a-ap-p1-lleno');
