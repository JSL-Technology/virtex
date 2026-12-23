const resps = [];
p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH','DELETE'].includes(r.request().method()) && !u.includes('/me/workspace')) { let b=''; try{b=(await r.text()).slice(0,500)}catch{}; resps.push(`${r.status()} ${r.request().method()} ${u.replace('http://localhost:3000','')} ${(r.request().postData()||'').slice(0,250)} => ${b}`);} });
async function openForm() {
  await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/fiscal', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1800);
  const d = p.getByRole('dialog').first();
  await d.getByRole('button', { name: 'Registrar rango' }).click();
  await p.waitForTimeout(800);
  return d;
}
async function fillRange(d, { type, serie='', from, to, until='', auth='' }) {
  await d.getByLabel('Tipo de documento').selectOption(type);
  if (serie) await d.getByLabel(/^Serie/).fill(serie);
  await d.getByLabel(/^Desde/).fill(String(from));
  await d.getByLabel(/^Hasta/).fill(String(to));
  if (until) { await d.locator('#fiscal-range-valid-until').fill(until); await d.locator('#fiscal-range-valid-until').press('Tab').catch(()=>{}); }
  if (auth) await d.getByLabel('Autorización').fill(auth);
}
async function toasts() { return [...new Set((await p.locator('[role=alert], [role=status]').allInnerTexts()).map(t=>t.trim()).filter(t=>t && !t.startsWith('Virtex Dev')))]; }
