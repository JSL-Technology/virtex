await apOpen(/Suministros Delta/, 'Suministros');
const a = p.getByLabel('Cuenta de gasto').first(); await a.click(); await p.waitForTimeout(1200);
let lb = await p.locator('[role=listbox]:visible').allInnerTexts(); console.log('LB0', JSON.stringify(lb).slice(0, 3000));
await a.fill('Papel'); await p.waitForTimeout(1200);
lb = await p.locator('[role=listbox]:visible').allInnerTexts(); console.log('LB1', JSON.stringify(lb).slice(0, 1000));
await a.fill('Oficina'); await p.waitForTimeout(1200);
lb = await p.locator('[role=listbox]:visible').allInnerTexts(); console.log('LB2', JSON.stringify(lb).slice(0, 1000));
