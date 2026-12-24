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
const list = [
  { name: 'Comercial Alfa SRL', docType: 'RNC', taxId: '101010632', kind: 'COMPANY', email: 'compras@alfa.example.com', address: 'Calle El Conde 101', city: 'Santo Domingo', prov: '01' },
  { name: 'María Gómez', docType: 'CEDULA', taxId: '00112345673', kind: 'INDIVIDUAL', email: 'maria.gomez@example.com', address: 'Calle 5 #12, Los Prados', city: 'Santo Domingo', prov: '01' },
  { name: 'Ministerio de Pruebas', docType: 'RNC', taxId: '401007551', kind: 'GOVERNMENT', email: 'compras@ministerio.example.gob.do', address: 'Av. México esq. Leopoldo Navarro', city: 'Santo Domingo', prov: '01' },
  { name: 'Zona Franca Beta SRL', docType: 'RNC', taxId: '130123454', kind: 'COMPANY', email: 'facturas@zfbeta.example.com', address: 'Parque Industrial Las Américas', city: 'Santo Domingo Este', prov: '32' },
  { name: 'Acme Imports LLC', docType: 'PASSPORT', taxId: 'X1234567', kind: 'FOREIGN', email: 'ap@acme.example.com', address: '100 Biscayne Blvd', city: 'Miami', country: 'US' },
];
for (const c of list) {
  const before = resps.length;
  await newCustomer(c);
  await p.getByRole('button', { name: 'Guardar cliente' }).click();
  await p.waitForTimeout(2000);
  console.log(c.name, '|', JSON.stringify(await toasts()), '|', p.url(), '|', JSON.stringify(resps.slice(before).map(x=>x.slice(0,260))));
}
await p.goto('http://localhost:4200/e/virtex-dev/contacts/customers', { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
await shot(p, '24-clientes-creados');
