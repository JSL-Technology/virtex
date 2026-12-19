await p.goto('http://localhost:4200/e/virtex-dev/overview', { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
await p.getByText('Inventario', { exact: true }).first().click();
await p.waitForTimeout(800);
const links = await p.locator('a[href*="/e/virtex-dev/"]').evaluateAll(els => els.map(e => (e.innerText||'').trim().replace(/\s+/g,' ') + ' -> ' + e.getAttribute('href')));
console.log(JSON.stringify([...new Set(links)]));
