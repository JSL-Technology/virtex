await p.goto('http://localhost:4200/e/virtex-dev/reports/fiscal-returns', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
console.log('URL', p.url());
await shot(p, '67a-declaraciones-lista');
const t = await p.locator('#main-content').innerText(); console.log(t.slice(0, 5000));
const ctrls = await p.locator('#main-content').locator('input:visible,select:visible').evaluateAll(els => els.map(e => ({id:e.id, fc:e.getAttribute('formcontrolname'), type:e.type, val:e.value, lab:(e.labels&&e.labels[0]?e.labels[0].innerText:'').trim().slice(0,50), opts: e.tagName==='SELECT' ? [...e.options].map(o=>o.value+'='+o.text.slice(0,50)) : undefined})));
console.log(JSON.stringify(ctrls).slice(0, 4000));
const b = (await p.locator('#main-content').getByRole('button').allInnerTexts()).map(x=>x.trim()).filter(Boolean); console.log('BTNS', JSON.stringify(b).slice(0, 2000));
