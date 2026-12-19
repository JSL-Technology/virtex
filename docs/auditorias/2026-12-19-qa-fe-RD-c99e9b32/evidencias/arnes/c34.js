await p.goto('http://localhost:4200/e/virtex-dev/invoices', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
await shot(p, '34-lista-facturas');
console.log((await p.locator('#main-content').innerText()).slice(0, 1500));
