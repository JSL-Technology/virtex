await newCustomer({ name: 'Cliente RNC Inválido SRL', docType: 'RNC', taxId: '131123456', kind: 'COMPANY' });
await shot(p, '23a-cliente-rnc-invalido');
const form = p.locator('form').first();
const t = await form.innerText(); const i = t.indexOf('Tipo de documento'); console.log('FORM', t.slice(i, i+400));
const btns = (await p.getByRole('button').allInnerTexts()).map(b=>b.trim()).filter(Boolean);
console.log('BTNS', JSON.stringify(btns.slice(-10)));
const save = p.getByRole('button', { name: /Guardar|Crear cliente|Crear/ }).last();
console.log('save:', await save.innerText(), await save.isEnabled());
if (await save.isEnabled()) { await save.click(); await p.waitForTimeout(2000); }
await shot(p, '23b-cliente-rnc-invalido-guardar');
console.log('TOASTS', JSON.stringify(await toasts()));
const t2 = await form.innerText().catch(()=> ''); const j = t2.indexOf('Tipo de documento'); console.log('FORM2', t2.slice(j, j+400));
console.log('URL', p.url());
console.log('RESPS', JSON.stringify(resps, null, 1));
