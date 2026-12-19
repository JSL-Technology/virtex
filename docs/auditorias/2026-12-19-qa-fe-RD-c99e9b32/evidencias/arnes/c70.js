await p.goto('http://localhost:4200/e/virtex-dev/reports/fiscal-returns', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
const t = await p.locator('#main-content').innerText(); const i = t.indexOf('IR-1 ·'); console.log(t.slice(i, i + 6000));
console.log('HAS 623', /623/.test(t), 'IR-13', /IR-13/.test(t), 'IR-18', /IR-18/.test(t), 'TSS', /TSS/.test(t));
