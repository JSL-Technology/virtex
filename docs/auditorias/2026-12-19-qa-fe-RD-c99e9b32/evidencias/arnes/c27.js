const resps = [];
p.on('response', async r => { const u = r.url(); if (u.includes(':3000/') && ['POST','PUT','PATCH'].includes(r.request().method()) && !u.includes('/me/workspace')) { let b=''; try{b=(await r.text()).slice(0,300)}catch{}; resps.push(`${r.status()} ${r.request().method()} ${u.replace('http://localhost:3000','')} => ${b}`);} });
const toasts = async () => [...new Set((await p.locator('[role=alert], [role=status]').allInnerTexts()).map(t=>t.trim()).filter(t=>t && !t.startsWith('Virtex Dev')))];
const prods = [
  { name: 'Laptop QA 14', sku: 'LAP-QA-14', price: '45000', stock: '50', cost: '30000', kind: 'GOOD', unit: 'UND', tax: 'TAXED', rate: '18%' },
  { name: 'Servicio de consultoría (hora)', sku: 'SRV-CONS', price: '2500', stock: '0', cost: '0', kind: 'SERVICE', unit: 'SRV', tax: 'TAXED', rate: '18%' },
  { name: 'Arroz selecto 10 lb', sku: 'ARZ-10', price: '450', stock: '200', cost: '300', kind: 'GOOD', unit: 'UND', tax: 'EXEMPT' },
  { name: 'Yogur natural 1 L', sku: 'YOG-1L', price: '100', stock: '100', cost: '60', kind: 'GOOD', unit: 'UND', tax: 'TAXED', rate: '16%' },
];
for (const x of prods) {
  const before = resps.length;
  await p.goto('http://localhost:4200/e/virtex-dev/inventory/products/new', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1500);
  await p.locator('#name').fill(x.name);
  await p.locator('#sku').fill(x.sku);
  await p.locator('#kind').selectOption(x.kind);
  await p.waitForTimeout(300);
  await p.locator('#price').fill(x.price);
  if (x.kind === 'GOOD') { await p.locator('#stock').fill(x.stock).catch(()=>{}); await p.locator('#cost').fill(x.cost).catch(()=>{}); }
  await p.locator('#unitOfMeasure').selectOption(x.unit).catch(()=>{});
  await p.locator('#taxTreatment').selectOption(x.tax);
  await p.waitForTimeout(300);
  if (x.rate) await p.locator('#taxRate').selectOption({ label: x.rate }).catch(e=>console.log('rate err', e.message.split('\n')[0]));
  if (x.sku === 'YOG-1L') await shot(p, '27a-producto-itbis16');
  await p.getByRole('button', { name: 'Guardar producto' }).click();
  await p.waitForTimeout(2000);
  console.log(x.name, JSON.stringify(await toasts()), p.url(), JSON.stringify(resps.slice(before).map(s=>s.slice(0,250))));
}
await p.goto('http://localhost:4200/e/virtex-dev/inventory/products', { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
await shot(p, '27b-productos');
console.log((await p.locator('#main-content').innerText()).slice(0,1200));
