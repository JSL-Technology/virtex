await p.goto('http://localhost:4200/e/virtex-dev/invoices/9578b6d6-f66e-48d0-abeb-e211d0617e98', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
console.log('URL', p.url());
const t = await p.locator('#main-content').innerText(); console.log(t.slice(0, 3500));
await shot(p, '71a-e31-rechazado');
const b = (await p.locator('#main-content').getByRole('button').allInnerTexts()).map(x=>x.trim()).filter(Boolean); console.log('BTNS', JSON.stringify(b));
