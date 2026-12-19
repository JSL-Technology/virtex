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
