await p.goto('http://localhost:4200/e/virtex-dev/invoices/6ad672af-ba90-4818-8f19-986802ac3ebc', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
const panel = p.getByText('Documento electrónico (DGII e-CF)').first();
await panel.scrollIntoViewIfNeeded();
await p.waitForTimeout(500);
await shot(p, '31-e31-estado-dgii');
const t = await p.locator('#main-content').innerText(); const i = t.indexOf('Documento electrónico'); console.log(t.slice(i, i+900));
