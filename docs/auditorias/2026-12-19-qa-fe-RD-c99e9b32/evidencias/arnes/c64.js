const ids = ['545c42f9-338d-4536-803c-b16a36520123'];
const rs = []; p.on('response', async (r) => { if (r.request().method() !== 'GET' && /api\/v1/.test(r.url())) { let b=''; try { b = (await r.text()).slice(0, 600); } catch {} rs.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace('http://localhost:3000','') + ' ' + b); } });
for (const id of ids) {
  await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/' + id, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
  await p.getByRole('button', { name: 'Enviar a aprobación' }).click();
  await p.waitForTimeout(1500);
  const dlg = await p.locator('[role=dialog]').allInnerTexts().catch(() => []); console.log('DLG', JSON.stringify(dlg).slice(0, 800));
  await shot(p, '65a-ap-enviar-aprobacion');
  const btns = await p.locator('[role=dialog] button').allInnerTexts().catch(() => []); console.log('DLG BTNS', JSON.stringify(btns));
}
console.log('RS', JSON.stringify(rs, null, 1).slice(0, 2000));
