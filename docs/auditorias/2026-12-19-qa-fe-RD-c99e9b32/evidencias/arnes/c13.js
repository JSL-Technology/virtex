const C = '/tmp/claude-0/s/257092491820/scratchpad/qa/cert/';
const cases = [
  ['13a-cert-clave-incorrecta', 'virtex-dev.p12', 'clave-equivocada', 'Firma QA'],
  ['13b-cert-otro-rnc', 'otro-rnc.p12', 'virtex-pruebas', 'Otro RNC'],
  ['13c-cert-vencido', 'vencido.p12', 'virtex-pruebas', 'Vencido'],
  ['13d-cert-valido', 'virtex-dev.p12', 'virtex-pruebas', 'Firma QA'],
];
const resps = [];
p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && r.request().method() === 'POST') { let b=''; try{b=(await r.text()).slice(0,700)}catch{}; resps.push(`${r.status()} ${u.replace('http://localhost:3000','')} ${b}`);} });
for (const [name, file, pass, alias] of cases) {
  await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/fiscal', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2000);
  const d = p.getByRole('dialog');
  await d.getByLabel('Alias').fill(alias);
  await d.getByLabel('Contraseña del certificado').fill(pass);
  await d.locator('input[type=file]').setInputFiles(C + file);
  const before = resps.length;
  const t0 = Date.now();
  await d.getByRole('button', { name: 'Subir certificado' }).click({ timeout: 5000 });
  await p.waitForTimeout(2500);
  const card = d.getByText('Certificado digital', { exact: true }).first();
  await card.scrollIntoViewIfNeeded().catch(()=>{});
  await p.waitForTimeout(300);
  await shot(p, name);
  const toasts = [...new Set((await p.locator('[role=alert], [role=status]').allInnerTexts()).map(t=>t.trim()).filter(t=>t && !t.startsWith('Virtex Dev')))];
  console.log('==', name, (Date.now()-t0)+'ms', JSON.stringify(toasts));
  console.log('   ', JSON.stringify(resps.slice(before)));
  // close toasts
  for (const b of await p.locator('[role=alert] button, [role=status] button').all()) await b.click().catch(()=>{});
}
const d = p.getByRole('dialog');
const txt = await d.innerText();
const i = txt.indexOf('Certificado digital');
console.log(txt.slice(i, i+1500));
