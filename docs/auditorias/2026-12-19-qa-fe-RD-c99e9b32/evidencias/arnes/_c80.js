const frResps = []; p.on('response', async (r) => { const u = r.url(); if (/localhost:3000\/api\/v1\/compliance/.test(u) && !/\/compliance\/returns$/.test(u)) { let b=''; try { const ct = r.headers()['content-type'] || ''; b = /json/.test(ct) ? (await r.text()).slice(0, 3000) : '[' + ct + ']'; } catch {} frResps.push(r.status() + ' ' + r.request().method() + ' ' + u.replace('http://localhost:3000/api/v1','') + ' ' + b); } });
async function frOpen() { await p.goto('http://localhost:4200/e/virtex-dev/reports/fiscal-returns', { waitUntil: 'networkidle' }); await p.waitForTimeout(2000); }
async function frCell(col) { const b = p.locator('tr', { hasText: 'diciembre de 2026' }).first().locator('td').nth(col).locator('button.fr-cell'); await b.evaluate(e => e.click()); await p.waitForTimeout(1000); }
async function frDetail() { return (await p.locator('section.fr-detail').first().innerText().catch(() => 'none')); }
async function frClick(sectionIdx, name) { const btn = p.locator('section.fr-detail').nth(sectionIdx).getByRole('button', { name }); await btn.evaluate(e => e.click()); }
async function frDownload(sectionIdx, fname) {
  const dlp = p.waitForEvent('download', { timeout: 20000 }).catch(e => null);
  await frClick(sectionIdx, 'Descargar');
  const d = await dlp; if (!d) { console.log('NO DOWNLOAD'); return null; }
  const path = 'dl/returns/' + (fname || d.suggestedFilename()); await d.saveAs(path); console.log('SAVED', path, d.suggestedFilename()); return path;
}
async function frToasts() { const t = await p.locator('[role=alert], [role=status]').allInnerTexts().catch(() => []); return t.filter(x => x && !/Periodo 2026-12 abierto/.test(x)); }
async function frReq(headRe, fname, before) {
  const sec = p.locator('section.fr-detail').filter({ has: p.locator('h2', { hasText: headRe }) }).first();
  if (!(await sec.count())) { console.log('NO SECTION', String(headRe)); return null; }
  if (before) await before(sec);
  const dlp = p.waitForEvent('download', { timeout: 25000 }).catch(() => null);
  await sec.getByRole('button', { name: /Descargar|Generando/ }).evaluate(e => e.click());
  const d = await dlp;
  await p.waitForTimeout(800);
  const t = await frToasts();
  if (!d) { console.log('NO DOWNLOAD', String(headRe), JSON.stringify(t).slice(0, 1500)); return null; }
  const path = 'dl/returns/' + (fname || d.suggestedFilename()); await d.saveAs(path); console.log('SAVED', String(headRe), path, d.suggestedFilename(), JSON.stringify(t).slice(0, 400)); return path;
}
await frOpen();
async function tryReq(re, name, before) {
  const sec = p.locator('section.fr-detail').filter({ has: p.locator('h2', { hasText: re }) }).first();
  if (before) await before(sec);
  const dlp = p.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await sec.getByRole('button', { name: /Descargar|Generando/ }).evaluate(e => e.click());
  let seen = [];
  for (let i = 0; i < 12; i++) { await p.waitForTimeout(400); const t = await frToasts(); for (const x of t) if (!seen.includes(x)) seen.push(x); }
  const d = await dlp;
  if (d) { const path = 'dl/returns/' + d.suggestedFilename(); await d.saveAs(path); console.log('SAVED', name, path); }
  console.log('TOASTS', name, JSON.stringify(seen).slice(0, 900));
  await sec.evaluate(e => e.scrollIntoView());
  await shot(p, '70-' + name);
}
await tryReq(/^Anticipo/, 'anticipo-sin-datos');
await tryReq(/^Anticipo/, 'anticipo-con-datos', async (sec) => {
  await p.locator('#fr-opt-ANTICIPO-ISR-ingresosBrutosAnterior').fill('2500000');
  await p.locator('#fr-opt-ANTICIPO-ISR-impuestoLiquidadoAnterior').fill('60000');
  await p.locator('#fr-opt-ANTICIPO-ISR-tamanoEmpresa').selectOption('PEQUENA');
  await p.locator('#fr-opt-ANTICIPO-ISR-cierreFiscal').selectOption('12');
  await p.locator('#fr-opt-ANTICIPO-ISR-agropecuario').selectOption('NO');
});
await tryReq(/^IR-1 ·/, 'ir1');
await tryReq(/^623/, '623');
await tryReq(/^Novedades TSS/, 'tss');
