for (const [id, name] of [['3d86c330-82e4-477c-94d0-77c148420301','41a-e44-estado'], ['7123c7fb-2862-48ef-b7ee-2f3f33360fb7','41b-e45-estado']]) {
  await p.goto('http://localhost:4200/e/virtex-dev/invoices/' + id, { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  const t = await p.locator('#main-content').innerText();
  const i = t.indexOf('Descripción'); console.log(name, '\n', t.slice(i, i+400));
  const j = t.indexOf('Estado ante DGII'); console.log(t.slice(j, j+700));
  await p.getByText('Documento electrónico (DGII e-CF)').first().scrollIntoViewIfNeeded();
  await p.waitForTimeout(400);
  await shot(p, name);
}
