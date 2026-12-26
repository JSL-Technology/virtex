const types = ['E31','E32','E33','E34','E41','E43','E44','E45','E46','E47'];
for (const type of types) {
  let d = await openForm();
  await d.getByLabel('Tipo de documento').selectOption(type);
  await p.waitForTimeout(300);
  const untilLabel = (await d.locator('label[for=fiscal-range-valid-until]').innerText().catch(()=>'?')).trim();
  const needsDate = untilLabel.includes('*');
  const before = resps.length;
  await fillRange(d, { type, from: 1, to: 1000, until: needsDate ? '31/12/2027' : '', auth: 'QA-' + type });
  await d.getByRole('button', { name: 'Registrar', exact: true }).click();
  await p.waitForTimeout(1500);
  console.log(type, 'label=', JSON.stringify(untilLabel.split('\n')[0]), 'toasts=', JSON.stringify(await toasts()), 'api=', JSON.stringify(resps.slice(before).map(x=>x.slice(0,330))));
  if (type === 'E31') await shot(p, '19a-rango-e31-registrado');
}
await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/fiscal', { waitUntil: 'networkidle' });
await p.waitForTimeout(2000);
const d = p.getByRole('dialog').first();
await d.getByText('Rangos autorizados', { exact: true }).scrollIntoViewIfNeeded();
await shot(p, '19b-rangos-registrados');
const t = await d.innerText(); const i = t.indexOf('Rangos autorizados'); console.log(t.slice(i, i+2200));
