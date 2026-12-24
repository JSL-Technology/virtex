await p.goto('http://localhost:4200/e/virtex-dev/masters/currencies/exchange-rates', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
console.log((await p.locator('#main-content').innerText()).slice(0, 900));
const b = (await p.locator('#main-content').getByRole('button').allInnerTexts()).map(x=>x.trim()).filter(Boolean);
console.log('BTNS', JSON.stringify(b));
