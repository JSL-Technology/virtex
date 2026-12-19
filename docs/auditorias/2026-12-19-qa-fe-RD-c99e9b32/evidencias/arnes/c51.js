for (const n of [4, 5]) {
  await p.goto('http://localhost:4200/e/virtex-dev/invoices/new', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  await pickCustomer('Comercial Alfa SRL');
  await addLine(0, 'Servicio de consultoría', n);
  await p.getByRole('button', { name: 'Emitir factura' }).click();
  await p.waitForTimeout(6000);
  console.log(n, JSON.stringify(await toasts()), p.url());
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
  const t = await p.locator('#main-content').innerText(); const q = t.indexOf('Estado ante DGII'); console.log(t.slice(q, q+500).replace(/\n+/g,' | '));
  await p.getByText('Documento electrónico (DGII e-CF)').first().scrollIntoViewIfNeeded().catch(()=>{});
  await shot(p, '57-' + n + '-estado');
}
