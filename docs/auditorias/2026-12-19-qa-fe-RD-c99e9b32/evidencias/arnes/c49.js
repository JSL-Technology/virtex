await p.goto('http://localhost:4200/e/virtex-dev/sales/history', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
await shot(p, '55a-tickets-pos');
console.log((await p.locator('#main-content').innerText()).slice(0, 1200));
const row = p.getByText('E310000000003').first();
if (await row.count()) { await row.click(); await p.waitForTimeout(2500); await shot(p, '55b-ticket-e31-error'); const t = await p.locator('#main-content').innerText(); const i = t.indexOf('Estado'); console.log('DETAIL', t.slice(0, 2500)); }
