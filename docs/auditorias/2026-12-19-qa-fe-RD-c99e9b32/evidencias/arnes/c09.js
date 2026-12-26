await p.goto('http://localhost:4200/e/virtex-dev/overview#settings/profile', { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
const d = p.getByRole('dialog');
const txt = await d.innerText();
console.log(txt.slice(0, 4000));
// list form controls
const ctrls = await d.locator('input,select,textarea').evaluateAll(els => els.map(e => ({tag:e.tagName, id:e.id, name:e.getAttribute('formcontrolname')||e.name, type:e.type, req:e.required, val:e.value, lab:(e.labels&&e.labels[0]?e.labels[0].innerText:'').trim(), aria:e.getAttribute('aria-invalid')})));
console.log(JSON.stringify(ctrls, null, 0));
