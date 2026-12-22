// Uso: node comprimir.mjs <carpeta-origen> <carpeta-destino> <expresión regular> — comprime PNG en paralelo (4 a la vez).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp');
const [de, a, re] = process.argv.slice(2);
const cola = fs
  .readdirSync(de)
  .filter((f) => f.endsWith('.png') && new RegExp(re).test(f));
let antes = 0,
  luego = 0;
await Promise.all(
  [...Array(4)].map(async () => {
    while (cola.length) {
      const f = cola.shift();
      const o = path.join(a, f);
      antes += fs.statSync(path.join(de, f)).size;
      await sharp(path.join(de, f))
        .resize({ width: 2400, withoutEnlargement: true })
        .png({ palette: true, quality: 90, effort: 9, compressionLevel: 9 })
        .toFile(o);
      luego += fs.statSync(o).size;
      console.log(f, Math.round(fs.statSync(o).size / 1024) + ' KB');
    }
  }),
);
console.log(`${Math.round(antes / 1024)} KB → ${Math.round(luego / 1024)} KB`);
