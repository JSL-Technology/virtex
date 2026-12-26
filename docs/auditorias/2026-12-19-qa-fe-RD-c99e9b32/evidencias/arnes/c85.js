await p.goto('http://localhost:4200/e/virtex-dev/invoices/bdb3965f-599e-4002-8aa6-700e373b8635', { waitUntil: 'networkidle' });
await p.waitForTimeout(2500);
const [dl] = await Promise.all([ p.waitForEvent('download', { timeout: 20000 }).catch(e => null), p.getByRole('button', { name: 'PDF', exact: true }).click() ]);
if (dl) { const f = '/tmp/claude-0/s/257092491820/scratchpad/qa/dl/' + dl.suggestedFilename(); await dl.saveAs(f); console.log('PDF saved', f); }
else { await p.waitForTimeout(3000); console.log('no download; pages', s.context.pages().length, s.context.pages().map(x=>x.url())); }
const [dx] = await Promise.all([ p.waitForEvent('download', { timeout: 20000 }).catch(e => null), p.getByText('Descargar XML firmado').first().click() ]);
if (dx) { const f = '/tmp/claude-0/s/257092491820/scratchpad/qa/dl/' + dx.suggestedFilename(); await dx.saveAs(f); console.log('XML saved', f); }
const link = await p.getByText('Abrir la consulta del timbre').first().getAttribute('href').catch(()=>null);
console.log('timbre href', link);
