const { chromium } = require('playwright'); const fs = require('fs');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
(async () => {
  const [file, out, title, ...hl] = process.argv.slice(2);
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1280, height: 100 }, deviceScaleFactor: 2 });
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const body = lines.map((l) => `<div class="${hl.some((h) => l.includes(h)) ? 'hl' : ''}">${esc(l) || '&nbsp;'}</div>`).join('');
  await pg.setContent(`<html><body style="margin:0;font-family:system-ui;background:#fff"><div style="padding:14px 18px;background:#1f2937;color:#fff;font-size:15px">${esc(title)}<div style="font-size:12px;opacity:.75;margin-top:4px">Salida tal como la registró la herramienta de prueba (QA, 19-dic-2026)</div></div><pre style="margin:0;padding:14px 18px;font:13px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap">${body}</pre><style>.hl{background:#fde68a;outline:1px solid #f59e0b}</style></body></html>`);
  await pg.screenshot({ path: out, fullPage: true }); await b.close(); console.log('OK', out);
})();
