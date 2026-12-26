await apOpen(/Suministros Delta/, 'Suministros');
await p.locator('#supplierFiscalNumber').fill('B0100000123');
await p.locator('#supplierInvoiceNumber').fill('SD-4521');
await p.locator('#paymentMethodCode').selectOption('02');
await apLine(0, 'Resmas de papel carta', 10, 300, 'GOODS', 'papel');
await p.getByRole('button', { name: 'Mostrar' }).click(); await p.waitForTimeout(500);
await apVals();
await shot(p, '60a-ap-p1-lleno');
