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
