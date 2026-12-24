const resps = [];
p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH','DELETE'].includes(r.request().method()) && !u.includes('/me/workspace')) { let b=''; try{b=(await r.text()).slice(0,500)}catch{}; resps.push(`${r.status()} ${r.request().method()} ${u.replace('http://localhost:3000','')} => ${b}`);} });
await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/fiscal', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
const d = p.getByRole('dialog').first();
await d.getByText('Pre-certificación (TesteCF)', { exact: true }).first().click();
await p.waitForTimeout(800);
await p.getByRole('button', { name: 'Cambiar ambiente' }).click();
await p.waitForTimeout(1500);
await shot(p, '15a-step-up');
const dl = await p.getByRole('dialog').allInnerTexts();
console.log('DIALOGS', JSON.stringify(dl.slice(1).map(t=>t.slice(0,500))));
const pw = p.locator('input[type=password]:visible');
console.log('pw inputs', await pw.count());
if (await pw.count()) {
  await pw.last().fill(process.env.QA_SEED_PASSWORD);
  const btns = await p.getByRole('dialog').last().getByRole('button').allInnerTexts();
  console.log('STEPUP BTNS', JSON.stringify(btns));
  await p.getByRole('dialog').last().getByRole('button', { name: /Confirmar|Continuar|Verificar/ }).first().click();
  await p.waitForTimeout(2500);
}
await shot(p, '15b-ambiente-testecf');
const toasts = [...new Set((await p.locator('[role=alert], [role=status]').allInnerTexts()).map(t=>t.trim()).filter(t=>t && !t.startsWith('Virtex Dev')))];
console.log('TOASTS', JSON.stringify(toasts));
console.log('RESPS', JSON.stringify(resps, null, 1));
const txt = await p.getByRole('dialog').first().innerText();
const i = txt.indexOf('Autoridad fiscal');
console.log(txt.slice(i, i+700));
