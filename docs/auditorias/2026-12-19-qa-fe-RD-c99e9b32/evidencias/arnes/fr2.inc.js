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
