const resps = [];
p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH','DELETE'].includes(r.request().method()) && !u.includes('/me/workspace')) { let b=''; try{b=(await r.text()).slice(0,500)}catch{}; resps.push(`${r.status()} ${r.request().method()} ${u.replace('http://localhost:3000','')} ${(r.request().postData()||'').slice(0,300)} => ${b}`);} });
async function toasts() { return [...new Set((await p.locator('[role=alert], [role=status]').allInnerTexts()).map(t=>t.trim()).filter(t=>t && !t.startsWith('Virtex Dev')))]; }
async function newCustomer(c) {
  await p.goto('http://localhost:4200/e/virtex-dev/contacts/customers/new', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1500);
  await p.locator('#companyName').fill(c.name);
  if (c.docType) await p.locator('#identityDocumentTypeCode').selectOption(c.docType);
  if (c.taxId) { await p.locator('#taxId').fill(c.taxId); await p.locator('#taxId').blur(); }
  if (c.kind) await p.locator('#taxpayerType').selectOption(c.kind);
  if (c.email) await p.locator('#email').fill(c.email);
  if (c.address) await p.locator('#address').fill(c.address);
  if (c.city) await p.locator('#city').fill(c.city);
  if (c.country) await p.locator('#country').selectOption(c.country);
  if (c.prov) await p.locator('#stateOrProvince').selectOption(c.prov);
  await p.waitForTimeout(500);
}
await newCustomer({ name: 'Cliente RNC Inválido SRL', docType: 'RNC', taxId: '131123456', kind: 'COMPANY' });
await shot(p, '23a-cliente-rnc-invalido');
const form = p.locator('form').first();
const t = await form.innerText(); const i = t.indexOf('Tipo de documento'); console.log('FORM', t.slice(i, i+400));
const btns = (await p.getByRole('button').allInnerTexts()).map(b=>b.trim()).filter(Boolean);
console.log('BTNS', JSON.stringify(btns.slice(-10)));
const save = p.getByRole('button', { name: /Guardar|Crear cliente|Crear/ }).last();
console.log('save:', await save.innerText(), await save.isEnabled());
if (await save.isEnabled()) { await save.click(); await p.waitForTimeout(2000); }
await shot(p, '23b-cliente-rnc-invalido-guardar');
console.log('TOASTS', JSON.stringify(await toasts()));
const t2 = await form.innerText().catch(()=> ''); const j = t2.indexOf('Tipo de documento'); console.log('FORM2', t2.slice(j, j+400));
console.log('URL', p.url());
console.log('RESPS', JSON.stringify(resps, null, 1));
