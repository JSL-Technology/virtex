await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/fiscal', { waitUntil: 'networkidle' });
await p.waitForTimeout(3000);
const d = p.getByRole('dialog').first();
const t = await d.innerText(); const i = t.indexOf('Autoridad fiscal'); console.log(t.slice(i, i+2600));
await d.getByText('Servicios de receptor electrónico').first().scrollIntoViewIfNeeded().catch(e=>console.log('scroll err'));
await p.waitForTimeout(500);
await shot(p, '56a-autoridad-fiscal');
