const rs = []; p.on('response', async (r) => { if (r.request().method() !== 'GET' && /api\/v1\/accounts-payable/.test(r.url())) { let b=''; try { b = (await r.text()).slice(0, 700); } catch {} rs.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace('http://localhost:3000','') + ' ' + b); } });
await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/payments/new?billId=38275b08-ce2d-49fc-8781-d19dba094309', { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
await p.locator('[formcontrolname="reference"]').fill('TRF-778812');
await p.getByRole('button', { name: 'Registrar pago' }).click();
await p.waitForTimeout(1500);
const dlg = await p.locator('[role=dialog]').allInnerTexts().catch(() => []); console.log('DLG', JSON.stringify(dlg).slice(0, 600));
if (dlg.length) { await shot(p, '66b-ap-pago-confirmacion'); const bs = await p.locator('[role=dialog] button').allInnerTexts(); console.log('DB', JSON.stringify(bs)); await p.locator('[role=dialog] button').last().click(); await p.waitForTimeout(2500); }
const d2 = await p.locator('[role=dialog]').allInnerTexts().catch(() => []); console.log('DLG2', JSON.stringify(d2).slice(0, 600));
if (d2.length) { await shot(p, '66b2-ap-pago-stepup'); const pw = p.locator('[role=dialog] input[type=password]'); if (await pw.count()) { await pw.fill(process.env.QA_SEED_PASSWORD); const bs2 = await p.locator('[role=dialog] button').allInnerTexts(); console.log('DB2', JSON.stringify(bs2)); await p.locator('[role=dialog] button').last().click(); await p.waitForTimeout(3000); } }
console.log('URL', p.url());
const toasts = await p.locator('[role=alert], [role=status]').allInnerTexts().catch(() => []); console.log('TOASTS', JSON.stringify(toasts.filter(Boolean)).slice(0, 600));
await shot(p, '66c-ap-pago-registrado');
console.log('RS', JSON.stringify(rs, null, 1).slice(0, 2500));
