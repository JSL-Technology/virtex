await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/fiscal', { waitUntil: 'networkidle' });
await p.waitForTimeout(3500);
const d = p.getByRole('dialog').first();
const t = await d.innerText(); const i = t.indexOf('Autoridad fiscal'); console.log(t.slice(i, i + 3000));
const card = d.locator('section, div').filter({ hasText: /^Autoridad fiscal/ }).first();
await d.getByText('Autoridad fiscal', { exact: true }).first().evaluate(e => e.scrollIntoView({ block: 'start' })).catch(() => {});
await p.waitForTimeout(600);
await shot(p, '72b-autoridad-fiscal-caida');
