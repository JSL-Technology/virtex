await newCustomer({ name: 'Global Trade GmbH', kind: 'FOREIGN', email: 'ap@globaltrade.example.de', address: 'Friedrichstraße 1', city: 'Berlín', country: 'DE' });
await p.locator('#taxId').fill('');
await p.getByRole('button', { name: 'Guardar cliente' }).click();
await p.waitForTimeout(2000);
console.log('cust', JSON.stringify(await toasts()));
