async function fillP5(ncf) {
  await apOpen(/Suministros Delta/, 'Suministros');
  await p.locator('#supplierFiscalNumber').fill(ncf);
  await p.locator('#supplierInvoiceNumber').fill('SD-' + ncf.slice(-4));
  await p.locator('#paymentMethodCode').selectOption('02');
  await apLine(0, 'Consultoría en sistemas (diciembre)', 1, 20000, 'SERVICES');
  await apAcct(0, 'Honorarios');
  await p.getByRole('button', { name: 'Mostrar' }).click(); await p.waitForTimeout(500);
  await apSel('fiscal-purchaseCategory', '02');
  await apSel('fiscal-withholdingServiceCategory', 'PROFESSIONAL');
  await apNum('taxAmount', 3600);
  await p.waitForTimeout(500);
}
await fillP5('B0100000124');
await apSave('64a-ap-p5-b01-profesional-sin-retencion');
apResps.length = 0;
await fillP5('E310000000777');
await apSave('64b-ap-p5-ecf-profesional');
const t = await p.locator('#main-content').innerText(); const k = t.indexOf('Desglose fiscal'); console.log(t.slice(k, k + 400));
