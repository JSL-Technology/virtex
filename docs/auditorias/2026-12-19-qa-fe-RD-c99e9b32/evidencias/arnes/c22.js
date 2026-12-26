await p.goto('http://localhost:4200/e/virtex-dev/contacts/customers', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
await shot(p, '22a-clientes');
await p.getByText('Nuevo cliente', { exact: true }).first().click();
await p.waitForTimeout(2000);
await shot(p, '22b-nuevo-cliente');
const ctrls = await p.locator('input:visible,select:visible,textarea:visible').evaluateAll(els => els.map(e => ({tag:e.tagName, id:e.id, fc:e.getAttribute('formcontrolname'), type:e.type, val:e.value, lab:(e.labels&&e.labels[0]?e.labels[0].innerText:'').trim().slice(0,60), ph:e.placeholder, opts: e.tagName==='SELECT' ? [...e.options].map(o=>o.value+'='+o.text).slice(0,12) : undefined})));
console.log(JSON.stringify(ctrls, null, 0).slice(0, 6000));
console.log('URL', p.url());
