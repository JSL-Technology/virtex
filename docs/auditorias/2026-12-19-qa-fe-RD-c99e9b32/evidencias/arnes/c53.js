const toasts = async () => [...new Set((await p.locator('[role=alert], [role=status]').allInnerTexts()).map(t=>t.trim()).filter(t=>t && !t.startsWith('Virtex Dev')))];
const list = [
  { name: 'Suministros Delta SRL', doc: 'RNC', id: '101000112', kind: 'COMPANY', country: 'DO' },
  { name: 'Pedro Martínez', doc: 'CEDULA', id: '40200123459', kind: 'INDIVIDUAL', country: 'DO' },
  { name: 'Cloud Services Inc.', doc: 'PASSPORT', id: '987654321', kind: 'FOREIGN', country: 'US' },
  { name: 'José Ramírez', doc: 'CEDULA', id: '00100000017', kind: 'INDIVIDUAL', country: 'DO' },
];
for (const s of list) {
  await p.goto('http://localhost:4200/e/virtex-dev/contacts/suppliers/new', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1500);
  await p.locator('#name').fill(s.name);
  await p.locator('#identityDocumentTypeCode').selectOption(s.doc);
  await p.locator('#taxId').fill(s.id);
  await p.locator('#country').selectOption(s.country);
  await p.locator('#taxpayerType').selectOption(s.kind);
  await p.getByRole('button', { name: 'Guardar proveedor' }).click();
  await p.waitForTimeout(2000);
  console.log(s.name, JSON.stringify(await toasts()));
}
