const rs = []; p.on('response', async (r) => { if (r.request().method() !== 'GET' && /api\/v1\/accounts-payable/.test(r.url())) { let b=''; try { b = (await r.text()).slice(0, 300); } catch {} rs.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace('http://localhost:3000','') + ' ' + b); } });
// post P3b
await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/5577b224-26b1-4ffb-b363-1fc9c51523ff', { waitUntil: 'networkidle' }); await p.waitForTimeout(1000);
await p.getByRole('button', { name: 'Enviar a aprobación' }).click(); await p.waitForTimeout(800);
await p.locator('[role=dialog]').getByRole('button', { name: 'Aceptar' }).click(); await p.waitForTimeout(2500);
// void P3
await p.goto('http://localhost:4200/e/virtex-dev/accounts-payable/25aa09f9-4266-4a02-9a1f-63ec9151a63d', { waitUntil: 'networkidle' }); await p.waitForTimeout(1000);
await p.getByRole('button', { name: 'Anular' }).click(); await p.waitForTimeout(1000);
const dlg = await p.locator('[role=dialog]').allInnerTexts(); console.log('DLG', JSON.stringify(dlg).slice(0, 800));
await shot(p, '62g-ap-p3-anular');
const ta = p.locator('[role=dialog] textarea, [role=dialog] input[type=text]');
if (await ta.count()) await ta.first().fill('Registrada sin número de documento para el 609; se sustituye por la factura con B17.');
const bs = await p.locator('[role=dialog] button').allInnerTexts(); console.log('DB', JSON.stringify(bs));
await p.locator('[role=dialog] button').last().click(); await p.waitForTimeout(2000);
const d2 = await p.locator('[role=dialog]').allInnerTexts().catch(() => []); if (d2.length) { console.log('DLG2', JSON.stringify(d2).slice(0, 300)); const pw = p.locator('[role=dialog] input[type=password]'); if (await pw.count()) { await pw.fill(process.env.QA_SEED_PASSWORD); await p.locator('[role=dialog] button').last().click(); await p.waitForTimeout(2500); } }
const head = (await p.locator('#main-content').innerText()).split('\n').slice(0, 30).join(' | '); console.log('HEAD', head.slice(head.indexOf('Factura de proveedor Sin NCF |'), 600));
console.log('RS', JSON.stringify(rs, null, 1).slice(0, 2500));
