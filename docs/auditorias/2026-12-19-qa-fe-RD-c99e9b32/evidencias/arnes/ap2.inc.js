async function apAcct(i, text) { const a = p.getByLabel('Cuenta de gasto').nth(i); await a.click(); await a.fill(text); await p.waitForTimeout(900); await p.locator('[role=listbox]:visible [role=option]').first().click(); await p.waitForTimeout(300); }
async function apSel(id, v) { await p.locator('#' + id).selectOption(v); }
async function apNum(id, v) { const f = p.locator('#' + id); await f.fill(String(v)); await f.blur(); }
const apResps = [];
p.on('response', async (r) => { const u = r.url(); if (/accounts-payable|vendor-bills/.test(u) && r.request().method() !== 'GET') { let b = ''; try { b = (await r.text()).slice(0, 1500); } catch {} apResps.push(r.status() + ' ' + r.request().method() + ' ' + u.replace('http://localhost:4200', '') + ' ' + b); } });
async function apSave(name) {
  await p.getByRole('button', { name: 'Guardar factura' }).click();
  await p.waitForTimeout(3000);
  console.log('URL', p.url());
  console.log('RESPS', JSON.stringify(apResps, null, 1).slice(0, 3000));
  const toasts = await p.locator('[role=alert], [role=status], .toast, vx-toast').allInnerTexts().catch(() => []); console.log('TOASTS', JSON.stringify(toasts.filter(Boolean)).slice(0, 800));
  await shot(p, name);
}
