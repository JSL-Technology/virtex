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
