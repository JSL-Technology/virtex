const ids = { P1: '545c42f9-338d-4536-803c-b16a36520123', P2: '38275b08-ce2d-49fc-8781-d19dba094309', P3: '25aa09f9-4266-4a02-9a1f-63ec9151a63d', P4: '5a5cd854-901a-404e-9bcb-c07e02676a13', P5: '207b2264-e573-44cc-bda2-d77af4575bb2' };
const rs = []; p.on('response', async (r) => { if (r.request().method() !== 'GET' && /api\/v1\/(accounts-payable|approval)/.test(r.url())) { let b=''; try { b = (await r.text()).slice(0, 400); } catch {} rs.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace('http://localhost:3000','') + ' ' + b); } });
for (const [k, id] of Object.entries(ids)) {
  await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/' + id, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1000);
  const b = p.getByRole('button', { name: 'Enviar a aprobación' });
  if (await b.count()) { await b.click(); await p.waitForTimeout(800); await p.locator('[role=dialog]').getByRole('button', { name: 'Aceptar' }).click(); await p.waitForTimeout(2500); }
  const head = (await p.locator('#main-content').innerText()).split('\n').slice(0, 25).join(' | ');
  console.log(k, head.slice(head.indexOf('Factura de proveedor', 120), head.indexOf('Factura de proveedor', 120) + 220));
  if (k === 'P2') await shot(p, '65b-ap-p2-contabilizada');
}
console.log('RS', JSON.stringify(rs, null, 1).slice(0, 4000));
