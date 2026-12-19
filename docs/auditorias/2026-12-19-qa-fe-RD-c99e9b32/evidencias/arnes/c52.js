await p.goto('http://localhost:4200/e/virtex-dev/contacts/suppliers', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
await p.getByText(/^Nuevo proveedor$/).first().click();
await p.waitForTimeout(2000);
console.log('URL', p.url());
const ctrls = await p.locator('#main-content').locator('input:visible,select:visible,textarea:visible').evaluateAll(els => els.map(e => ({id:e.id, type:e.type, val:e.value, lab:(e.labels&&e.labels[0]?e.labels[0].innerText:'').trim().slice(0,50), opts: e.tagName==='SELECT' ? [...e.options].map(o=>o.value+'='+o.text.slice(0,30)).slice(0,14) : undefined})));
console.log(JSON.stringify(ctrls).slice(0, 4000));
const b = (await p.locator('#main-content').getByRole('button').allInnerTexts()).map(x=>x.trim()).filter(Boolean); console.log('BTNS', JSON.stringify(b));
