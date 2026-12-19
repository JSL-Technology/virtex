await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/new?fromReceived=74e89e94-7908-40a4-b531-19f9921cdd3d', { waitUntil: 'networkidle' });
await p.waitForTimeout(3000);
await p.getByRole('button', { name: 'Mostrar' }).click().catch(() => {}); await p.waitForTimeout(600);
const v = await p.locator('#main-content').locator('input:visible,select:visible').evaluateAll(els => els.filter(e => e.id || e.getAttribute('formcontrolname')).map(e => (e.id || e.getAttribute('formcontrolname')) + '=' + e.value));
console.log('VALS', JSON.stringify(v));
const t = await p.locator('#main-content').innerText(); console.log(t.slice(0, 1800));
await shot(p, '73b-registrar-desde-recibido');
