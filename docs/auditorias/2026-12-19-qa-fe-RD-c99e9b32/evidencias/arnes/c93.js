await frOpen();
async function cap(re, name) {
  const sec = p.locator('section.fr-detail').filter({ has: p.locator('h2', { hasText: re }) }).first();
  if (!(await sec.count())) { console.log('NO SECTION', String(re)); return; }
  await sec.evaluate(e => e.scrollIntoView({ block: 'start' }));
  await p.waitForTimeout(400);
  console.log('PANEL', name, JSON.stringify((await sec.innerText()).slice(0, 900)));
  const dlp = p.waitForEvent('download', { timeout: 10000 }).catch(() => null);
  await sec.getByRole('button', { name: /Descargar|Generando/ }).evaluate(e => e.click());
  let seen = [];
  for (let i = 0; i < 10; i++) { await p.waitForTimeout(350); const t = await frToasts(); for (const x of t) if (!seen.includes(x)) seen.push(x); }
  const d = await dlp;
  if (d) { const path = 'dl/returns/' + d.suggestedFilename(); await d.saveAs(path); console.log('SAVED', name, path); }
  console.log('TOASTS', name, JSON.stringify(seen).slice(0, 1500));
  await sec.evaluate(e => e.scrollIntoView({ block: 'start' }));
  await shot(p, name);
}
await cap(/^IT-1/, '76-it1-panel');
await cap(/^IR-17/, '77-ir17-panel');
await cap(/^607-FC|^607 FC|Resumen de facturas de consumo/, '78-607fc-panel');
await cap(/^IR-3/, '79-ir3-403');
console.log('RESPS', JSON.stringify(frResps.filter(x => !/GET \/compliance\/filings/.test(x)).map(x => x.slice(0, 400)), null, 1).slice(0, 4000));
