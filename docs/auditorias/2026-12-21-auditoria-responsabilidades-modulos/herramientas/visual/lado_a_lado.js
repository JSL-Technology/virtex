/** Junta varias imágenes en una hoja para revisarlas: node lado_a_lado.js <salida.jpg> <ancho de cada una> <columnas> img1 img2 … */
const sharp = require('sharp');
const [out, w, cols, ...files] = process.argv.slice(2);
(async () => {
  const W = Number(w),
    C = Number(cols);
  const parts = await Promise.all(
    files.map(async (f) => {
      const b = await sharp(f)
        .resize({ width: W })
        .jpeg({ quality: 82 })
        .toBuffer();
      const m = await sharp(b).metadata();
      return { b, h: m.height };
    }),
  );
  const rows = [];
  for (let i = 0; i < parts.length; i += C) rows.push(parts.slice(i, i + C));
  let y = 0;
  const comp = [];
  for (const r of rows) {
    r.forEach((p, i) => comp.push({ input: p.b, left: i * (W + 8), top: y }));
    y += Math.max(...r.map((p) => p.h)) + 8;
  }
  await sharp({
    create: { width: C * (W + 8), height: y, channels: 3, background: '#c33' },
  })
    .composite(comp)
    .jpeg({ quality: 82 })
    .toFile(out);
  console.log(out, C * (W + 8), y);
})();
