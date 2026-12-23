await p.goto('http://localhost:4200/e/virtex-dev/invoices/new', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
await pickCustomer('Comercial Alfa SRL');
await addLine(0, 'Servicio de consultoría', 2);
await p.getByText('Fiscal y cobro', { exact: true }).first().click();
await p.waitForTimeout(800);
await p.locator('#paymentMethod').selectOption('CREDIT');
await p.waitForTimeout(400);
await p.getByRole('button', { name: 'Emitir factura' }).click();
await p.waitForTimeout(2000);
const dl = await p.getByRole('dialog').allInnerTexts();
if (dl.length) { const conf = p.getByRole('dialog').last().getByRole('button', { name: /Emitir|Confirmar|Sí/ }).first(); if (await conf.count()) { await conf.click(); await p.waitForTimeout(6000); } }
console.log('URL', p.url());
console.log('TOASTS', JSON.stringify(await toasts()));
const t = await p.locator('#main-content').innerText(); const i = t.indexOf('Documento electrónico'); console.log(t.slice(i, i + 1500));
await shot(p, '72a-e31-durante-caida-dgii');
console.log('RESPS', JSON.stringify(resps.map(x => x.slice(0, 400)), null, 1).slice(0, 2500));
