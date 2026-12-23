const resps = [];
p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH','DELETE'].includes(r.request().method()) && !u.includes('/me/workspace')) { let b=''; try{b=(await r.text()).slice(0,1500)}catch{}; resps.push(`${r.status()} ${r.request().method()} ${u.replace('http://localhost:3000','')} ${(r.request().postData()||'').slice(0,1500)} => ${b}`);} });
const toasts = async () => [...new Set((await p.locator('[role=alert], [role=status]').allInnerTexts()).map(t=>t.trim()).filter(t=>t && !t.startsWith('Virtex Dev')))];
async function pickCustomer(name) {
  const c = p.locator('#customerId');
  await c.click(); await c.fill(name.slice(0, 8));
  await p.waitForTimeout(1200);
  await p.getByRole('option', { name: new RegExp(name) }).first().click();
  await p.waitForTimeout(800);
}
async function addLine(idx, product, qty, price) {
  const rows = p.locator('input[aria-label="Artículo"]');
  while (await rows.count() <= idx) { await p.getByRole('button', { name: '+ Agregar línea' }).click(); await p.waitForTimeout(400); }
  const a = rows.nth(idx);
  await a.click(); await a.fill(product.slice(0, 6));
  await p.waitForTimeout(1200);
  await p.getByRole('option', { name: new RegExp(product.replace(/[()]/g, '.')) }).first().click();
  await p.waitForTimeout(600);
  if (qty) await p.locator('input[formcontrolname=quantity]').nth(idx).fill(String(qty));
  if (price) await p.locator('input[formcontrolname=unitPrice]').nth(idx).fill(String(price));
  await p.locator('input[formcontrolname=quantity]').nth(idx).press('Tab');
  await p.waitForTimeout(400);
}
async function dumpCtrls(scope) {
  return await (scope || p.locator('#main-content')).locator('input:visible,select:visible,textarea:visible').evaluateAll(els => els.map(e => ({id:e.id, fc:e.getAttribute('formcontrolname'), type:e.type, val:e.value, lab:(e.labels&&e.labels[0]?e.labels[0].innerText:'').trim().slice(0,60), opts: e.tagName==='SELECT' ? [...e.options].map(o=>o.value+'='+o.text).slice(0,25) : undefined})));
}
const fs = require('fs');
const CTL = '/tmp/claude-0/s/257092491820/scratchpad/qa/sim/control.json';
const setOutage = (v) => { const c = JSON.parse(fs.readFileSync(CTL, 'utf8')); c.outage = v; fs.writeFileSync(CTL, JSON.stringify(c)); console.log('OUTAGE =', v); };
async function toPanel() {
  await p.evaluate(() => { const el = [...document.querySelectorAll('h1,h2,h3,h4,div,span')].find(e => e.textContent.trim() === 'Documento electrónico (DGII e-CF)'); if (el) el.scrollIntoView({ block: 'start' }); });
  await p.waitForTimeout(300); await p.mouse.wheel(0, -120); await p.waitForTimeout(700);
}
const panelText = async () => { const t = await p.locator('#main-content').innerText(); const i = t.indexOf('Documento electrónico'); return t.slice(i, i + 900); };
setOutage(true);
await p.goto('http://localhost:4200/e/virtex-dev/invoices/new', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
await pickCustomer('Comercial Alfa SRL');
await addLine(0, 'Servicio de consultoría', 1);
await p.getByText('Fiscal y cobro', { exact: true }).first().click();
await p.waitForTimeout(800);
await p.locator('#paymentMethod').selectOption('CREDIT');
await p.waitForTimeout(400);
await p.getByRole('button', { name: 'Emitir factura' }).click();
await p.waitForTimeout(2000);
const dl = await p.getByRole('dialog').allInnerTexts();
if (dl.length) { const conf = p.getByRole('dialog').last().getByRole('button', { name: /Emitir|Confirmar|Sí/ }).first(); if (await conf.count()) { await conf.click(); await p.waitForTimeout(6000); } }
const invUrl = p.url();
console.log('URL', invUrl);
console.log('TOASTS', JSON.stringify(await toasts()));
await p.waitForTimeout(4000);
await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
await toPanel();
console.log('PANEL-CAIDA', await panelText());
await shot(p, 'r70-e31-contingencia-panel');
// Autoridad fiscal card during the outage
await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/fiscal', { waitUntil: 'networkidle' });
await p.waitForTimeout(3500);
const d = p.getByRole('dialog').first();
const ok = await p.evaluate(() => {
  const dlg = document.querySelector('[role=dialog]') || document;
  const el = [...dlg.querySelectorAll('h1,h2,h3,h4,div,span')].find(e => e.childElementCount <= 1 && /^Autoridad fiscal/.test(e.textContent.trim()));
  if (!el) return false;
  el.scrollIntoView({ block: 'start' });
  return true;
});
await p.waitForTimeout(800);
const dt = await d.innerText().catch(() => ''); const k = dt.indexOf('Autoridad fiscal'); console.log('CARD found=' + ok, dt.slice(k, k + 900));
await shot(p, 'r72-autoridad-fiscal-caida');
// restore the authority and wait for the automatic retry
setOutage(false);
let txt = '';
for (let n = 0; n < 16; n++) {
  await p.waitForTimeout(15000);
  await p.goto(invUrl, { waitUntil: 'networkidle' }); await p.waitForTimeout(2000);
  txt = await panelText();
  const st = (txt.match(/Estado ante DGII\s+([^\n]+)/) || [])[1];
  console.log('POLL', n, st);
  if (/Aceptado|Rechazado/.test(st || '')) break;
}
await toPanel();
console.log('PANEL-DESPUES', await panelText());
await shot(p, 'r73b-e31-contingencia-aceptado-panel');
