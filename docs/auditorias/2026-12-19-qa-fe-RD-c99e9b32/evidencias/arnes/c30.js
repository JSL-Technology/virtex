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
