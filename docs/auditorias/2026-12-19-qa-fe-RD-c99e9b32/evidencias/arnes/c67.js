await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/38275b08-ce2d-49fc-8781-d19dba094309', { waitUntil: 'networkidle' });
await p.waitForTimeout(1000);
await p.getByRole('button', { name: 'Pagar' }).click().catch(async () => { await p.getByRole('link', { name: 'Pagar' }).click(); });
await p.waitForTimeout(2000);
console.log('URL', p.url());
const ctrls = await p.locator('#main-content').locator('input:visible,select:visible,textarea:visible').evaluateAll(els => els.map(e => ({id:e.id, fc:e.getAttribute('formcontrolname'), type:e.type, val:e.value, lab:(e.labels&&e.labels[0]?e.labels[0].innerText:'').trim().slice(0,50), aria:e.getAttribute('aria-label'), opts: e.tagName==='SELECT' ? [...e.options].map(o=>o.value+'='+o.text.slice(0,40)).slice(0,12) : undefined})));
console.log(JSON.stringify(ctrls).slice(0, 3000));
const t = await p.locator('#main-content').innerText(); console.log(t.slice(0, 1800));
await shot(p, '66a-ap-pago-form');
