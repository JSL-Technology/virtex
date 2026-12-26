await p.goto('http://localhost:4200/e/virtex-dev/invoices/6ad672af-ba90-4818-8f19-986802ac3ebc', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
await p.getByText('Documento electrónico (DGII e-CF)').first().scrollIntoViewIfNeeded();
await p.waitForTimeout(400);
await shot(p, '35-e31-aceptado');
const t = await p.locator('#main-content').innerText(); const i = t.indexOf('Estado ante DGII'); console.log(t.slice(i, i+500));
