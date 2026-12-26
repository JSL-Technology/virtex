await p.goto('http://localhost:4200/e/virtex-dev/sales/history', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
await p.getByText('E310000000003').first().click();
await p.waitForTimeout(2500);
console.log(p.url());
const t = await p.locator('#main-content').innerText().catch(() => '');
console.log(t.slice(0, 2500));
await shot(p, '55c-pos-e31-detalle');
const b = p.getByText(/Documento electrónico|Estado ante DGII/).first();
if (await b.count()) { await b.scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await shot(p, '55d-pos-e31-estado'); }
