await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/5a5cd854-901a-404e-9bcb-c07e02676a13', { waitUntil: 'networkidle' });
await p.waitForTimeout(1000);
await p.getByRole('button', { name: 'Enviar a aprobación' }).click(); await p.waitForTimeout(800);
await p.locator('[role=dialog]').getByRole('button', { name: 'Aceptar' }).click(); await p.waitForTimeout(1200);
const toasts = await p.locator('[role=alert], [role=status]').allInnerTexts().catch(() => []); console.log('TOASTS', JSON.stringify(toasts.filter(Boolean)).slice(0, 900));
await shot(p, '63c-ap-p4-sin-ncf-bloqueada');
const btn = (await p.locator('#main-content').getByRole('button').allInnerTexts()).map(x => x.trim()).filter(Boolean); console.log('BTNS', JSON.stringify(btn));
