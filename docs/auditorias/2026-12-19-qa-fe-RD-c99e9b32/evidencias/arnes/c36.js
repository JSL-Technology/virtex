await p.goto('http://localhost:4200/e/virtex-dev/invoices/6ad672af-ba90-4818-8f19-986802ac3ebc', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
await p.getByRole('button', { name: 'Nota de crédito', exact: true }).first().click();
await p.waitForTimeout(2500);
console.log('URL', p.url());
await shot(p, '36a-nc-form');
const dl = await p.getByRole('dialog').allInnerTexts();
console.log('DIALOGS', JSON.stringify(dl.map(x=>x.slice(0,1500))));
console.log(JSON.stringify(await dumpCtrls(p.locator('body')), null, 0).slice(0, 4000));
