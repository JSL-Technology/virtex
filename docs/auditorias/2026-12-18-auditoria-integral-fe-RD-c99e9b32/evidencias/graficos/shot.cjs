const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 672, height: 400 }, deviceScaleFactor: 1 });
  await p.goto('file://' + process.argv[2]);
  await p.screenshot({ path: process.argv[3], fullPage: true });
  const r = await p.evaluate(() => {
    const svg = document.querySelector('svg'); const vb = svg.viewBox.baseVal;
    const ts = [...svg.querySelectorAll('text')].map(t => { const b = t.getBBox(); return { id: t.getAttribute('data-claude-text-id') || t.textContent, x: b.x, y: b.y, w: b.width, h: b.height }; });
    const bad = ts.filter(t => t.x < 0 || t.x + t.w > vb.width - 24 || t.y + t.h > vb.height);
    const ov = [];
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) { const a = ts[i], c = ts[j]; if (a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h) ov.push([a.id, c.id]); }
    return { vb: [vb.width, vb.height], n: ts.length, bad, ov, maxBottom: Math.max(...ts.map(t => t.y + t.h)), widths: ts.map(t => [t.id, Math.round(t.x), Math.round(t.x + t.w)]) };
  });
  console.log(JSON.stringify(r));
  await b.close();
})();
