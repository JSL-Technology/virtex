await p.goto('http://localhost:4200/e/virtex-dev/invoices/6ad672af-ba90-4818-8f19-986802ac3ebc', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
await p.getByRole('button', { name: 'Nota de débito', exact: true }).first().click();
await p.waitForTimeout(1500);
const f = p.getByText(/Emitir nota de débito/).first();
await f.scrollIntoViewIfNeeded();
const t = await p.locator('#main-content').innerText(); const i = t.indexOf('Emitir nota de débito'); console.log(t.slice(i, i+900));
console.log(JSON.stringify(await dumpCtrls(p.locator('#main-content')), null, 0).slice(0, 3000));
await shot(p, '38a-nd-form');
