const inc = require('fs').readFileSync('/tmp/claude-0/s/257092491820/scratchpad/qa/rango.inc.js','utf8');
eval(inc);
let d = await openForm();
await fillRange(d, { type: 'E31', from: 100, to: 1 });
await p.waitForTimeout(500);
const formTxt = async () => { const t = await d.innerText(); const i = t.indexOf('Tipo de documento'); return t.slice(i, i+900); };
console.log('FORM-A', await formTxt());
const btns = (await d.getByRole('button').allInnerTexts()).map(b=>b.trim()).filter(Boolean);
console.log('BTNS', JSON.stringify(btns.slice(-8)));
const saveBtn = d.getByRole('button', { name: /Guardar|Registrar$|Registrar rango|Añadir|Agregar/ }).last();
console.log('save btn text', await saveBtn.innerText(), 'enabled', await saveBtn.isEnabled());
await d.getByLabel(/^Hasta/).scrollIntoViewIfNeeded();
await shot(p, '17a-rango-desde-mayor');
if (await saveBtn.isEnabled()) { await saveBtn.click(); await p.waitForTimeout(1500); await shot(p, '17b-rango-desde-mayor-guardar'); console.log('TOASTS', JSON.stringify(await toasts())); console.log('FORM-B', await formTxt()); }
console.log('RESPS', JSON.stringify(resps, null, 1));
