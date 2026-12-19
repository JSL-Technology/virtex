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
await newCustomer({ name: 'Global Trade GmbH', kind: 'FOREIGN', email: 'ap@globaltrade.example.de', address: 'Friedrichstraße 1', city: 'Berlín', country: 'DE' });
await p.locator('#taxId').fill('');
await p.getByRole('button', { name: 'Guardar cliente' }).click();
await p.waitForTimeout(2000);
console.log('cust', JSON.stringify(await toasts()));
