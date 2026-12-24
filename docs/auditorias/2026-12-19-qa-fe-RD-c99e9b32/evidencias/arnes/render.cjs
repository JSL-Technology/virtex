// node render.cjs : renders downloaded return files as evidence images, highlighting the lines in question.
const { chromium } = require('playwright');
const fs = require('fs');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const specs = [
  { file: 'dl/returns/606-202612-v2.txt', out: 'shots/80-606-archivo.png', title: 'Archivo 606 descargado (DGII_F_606_130456781_202612): línea del B17 en USD sin convertir', hl: [/B1700000001/] },
  { file: 'dl/returns/609-202612.txt', out: 'shots/81-609-archivo.png', title: 'Archivo 609 descargado: monto facturado 100.00 e ISR 15.00 en USD (en libros: RD$6,350.00 y RD$952.50)', hl: [/Cloud Services/] },
  { file: 'dl/returns/IT-1_borrador_202612.txt', out: 'shots/82-it1-archivo.png', title: 'Borrador IT-1 descargado: exportaciones en USD, NC sobre e-CF rechazado y aviso que atribuye mal la diferencia', hl: [/^4\|Notas de crédito/, /^8\|Exportaciones/, /^1\|Total de operaciones/, /^2\|Exportaciones de bienes/, /^21\|Total ITBIS cobrado/, /suma 25939/], pick: (() => { let it1 = false; return (l, i) => { if (/^IT-1 — II\./.test(l)) it1 = true; if (/^IT-1 — IV/.test(l)) it1 = false; return i < 16 || /suma 25939/.test(l) || (it1 && /^1\||^2\||^4\||^5\||^10\||^11\||^21\||^25\||^26\||^IT-1 — II|^IT-1 — III/.test(l)); }; })() },
  { file: 'dl/returns/IR-17_borrador_202612.txt', out: 'shots/83-ir17-archivo.png', title: 'Borrador IR-17 descargado: casilla 23 (art. 305-2) con 100.00 / 15.00 en USD', hl: [/^23\|/, /^2\|Honorarios/, /^25\|/], pick: (l, i) => i < 7 || /^2\||^22\||^23\||^24\||^25\||^27\||^29\||^37\|/.test(l) },
  { file: 'dl/returns/DGII_607_FC_202612.txt', out: 'shots/84-607fc-archivo.png', title: 'Resumen 607 de facturas de consumo descargado', hl: [] },
  { file: 'dl/returns/IR-2_borrador_202612_v2.txt', out: 'shots/85-ir2-archivo.png', title: 'Borrador IR-2 descargado: ingresos de los libros en RD$ (incluyen la factura rechazada y la NC sobre ella)', hl: [/^A\|/, /^12.0\|/], pick: (l, i) => i < 24 },
];
(async () => {
  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: 2 });
  for (const s of specs) {
    await pg.setViewportSize({ width: 1280, height: 100 });
    let lines = fs.readFileSync(s.file, 'utf8').split('\n');
    if (s.pick) { const keep = []; lines.forEach((l, i) => { if (s.pick(l, i)) keep.push(l); }); lines = keep; }
    const body = lines.map((l) => { const h = s.hl.some((r) => r.test(l)); return `<div class="${h ? 'hl' : ''}">${esc(l) || '&nbsp;'}</div>`; }).join('');
    await pg.setContent(`<html><body style="margin:0;font-family:system-ui;background:#f4f5f7"><div style="padding:14px 18px;background:#1f2937;color:#fff;font-size:15px">${esc(s.title)}<div style="font-size:12px;opacity:.75;margin-top:4px">Fuente: ${esc(s.file.replace('dl/returns/', ''))} — descargado desde Contabilidad › Declaraciones fiscales (QA, 19-dic-2026)</div></div><pre style="margin:0;padding:14px 18px;font:13px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all;background:#fff">${body}</pre><style>.hl{background:#fde68a;outline:1px solid #f59e0b}</style></body></html>`);
    const h = await pg.evaluate(() => document.body.scrollHeight);
    await pg.setViewportSize({ width: 1280, height: Math.min(h, 2400) });
    await pg.screenshot({ path: s.out, fullPage: true });
    console.log('OK', s.out, h);
  }
  await b.close();
})();
