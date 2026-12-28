/**
 * Seis pantallas, el mismo recorte: arriba a la izquierda del área de trabajo. Se dibuja una guía a 24 px (el
 * margen de la mayoría) y se compone una sola imagen para comparar margen, encabezado y acción principal.
 *   QA_PASSWORD=… node margenes.js <correo> <consistencia.json> <salida.png>
 */
const { chromium } = require('playwright');
const fs = require('fs');
const sharp = require('sharp');
const { openAs } = require('./sesion');
const [email, dataPath, outPath] = process.argv.slice(2);
const data = new Map(
  JSON.parse(fs.readFileSync(dataPath, 'utf8')).map((x) => [x.ruta, x]),
);
const ROUTES = [
  '/invoices',
  '/purchasing/orders',
  '/accounting/reconciliation',
  '/reports/aging/receivables',
  '/accounting/closing/checklist',
  '/accounting/treasury',
];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, email, {
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const parts = [];
  for (const r of ROUTES) {
    await s.page.goto(s.base + r);
    await s.page
      .waitForLoadState('networkidle', { timeout: 9000 })
      .catch(() => {});
    await s.page.waitForTimeout(900);
    const box = await s.page.evaluate(() => {
      const p = [...document.querySelectorAll('.dv-content-container')]
        .filter((e) => e.checkVisibility())
        .sort(
          (a, b) =>
            b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
        )[0];
      const b = p.getBoundingClientRect();
      return { x: b.left, y: b.top };
    });
    const png = await s.page.screenshot({
      clip: { x: box.x, y: box.y, width: 640, height: 190 },
    });
    const x = data.get(r);
    const bad = x.margen_izq < 20 || x.letra !== 24;
    const color = bad ? '#d92d20' : '#067647';
    const text = `${x.menu}: margen ${x.margen_izq} px, encabezado de ${x.letra} px`;
    const svg = `<svg width="1280" height="440"><rect x="0" y="0" width="1280" height="60" fill="${color}"/><text x="18" y="40" font-family="DejaVu Sans, sans-serif" font-size="25" font-weight="700" fill="#fff">${esc(text)}</text><line x1="48" y1="60" x2="48" y2="440" stroke="#b54708" stroke-width="3" stroke-dasharray="12 9"/></svg>`;
    parts.push(
      await sharp({
        create: { width: 1280, height: 440, channels: 3, background: '#fff' },
      })
        .composite([
          { input: png, left: 0, top: 60 },
          { input: Buffer.from(svg), left: 0, top: 0 },
        ])
        .png()
        .toBuffer(),
    );
    console.log(text);
  }
  const G = 24;
  const comp = parts.map((input, i) => ({
    input,
    left: G + (i % 2) * (1280 + G),
    top: G + Math.floor(i / 2) * (440 + G),
  }));
  await sharp({
    create: {
      width: 2 * 1280 + 3 * G,
      height: 3 * 440 + 4 * G,
      channels: 3,
      background: '#e4e4e7',
    },
  })
    .composite(comp)
    .png()
    .toFile(outPath);
  await s.save();
  await browser.close();
})().catch((e) => {
  console.error(String(e.message ?? e).split('\n')[0]);
  process.exit(1);
});
