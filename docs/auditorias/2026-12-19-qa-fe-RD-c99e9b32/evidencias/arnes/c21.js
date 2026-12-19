await p.goto('http://localhost:4200/e/virtex-dev/overview', { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
for (const mod of ['Ventas', 'Compras', 'Contabilidad']) {
  await p.getByText(mod, { exact: true }).first().click();
  await p.waitForTimeout(1000);
  if (mod === 'Ventas') await shot(p, '21-menu-ventas');
  const links = await p.locator('a[href*="/e/virtex-dev/"]').evaluateAll(els => els.map(e => (e.innerText||'').trim().replace(/\s+/g,' ') + ' -> ' + e.getAttribute('href')));
  console.log(mod, JSON.stringify([...new Set(links)]));
}
