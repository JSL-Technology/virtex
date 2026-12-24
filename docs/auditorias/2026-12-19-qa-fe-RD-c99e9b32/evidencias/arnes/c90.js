await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/new?fromReceived=74e89e94-7908-40a4-b531-19f9921cdd3d', { waitUntil: 'networkidle' });
await p.waitForTimeout(3500);
const seen = await p.locator('[role=alert], [role=status]').allInnerTexts().catch(() => []); console.log('TOASTS', JSON.stringify(seen.filter(x => !/Periodo 2026-12/.test(x))).slice(0, 800));
await p.getByRole('button', { name: 'Mostrar' }).click().catch(() => {}); await p.waitForTimeout(600);
const v = await p.locator('#main-content').locator('input:visible,select:visible').evaluateAll(els => els.filter(e => e.id || e.getAttribute('formcontrolname')).map(e => (e.id || e.getAttribute('formcontrolname')) + '=' + e.value));
console.log('VALS', JSON.stringify(v));
const t = await p.locator('#main-content').innerText(); const k = t.indexOf('Documento del proveedor'); console.log(t.slice(k, k + 700));
await shot(p, '73d-registrar-desde-recibido-ok');
