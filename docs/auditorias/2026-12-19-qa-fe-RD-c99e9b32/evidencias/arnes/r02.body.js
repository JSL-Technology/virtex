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
