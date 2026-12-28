/**
 * Lo que comparten los guiones de la auditoría visual: dónde viven los datos, las capturas y las sesiones (siempre fuera
 * del repositorio, en `$AUDITORIA_DIR/visual`) y qué empresas y personas QA- se usan.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ =
  process.env.AUDITORIA_DIR || path.join(os.tmpdir(), 'auditoria-33');
const DIR = path.join(RAIZ, 'visual');
const SHOTS = path.join(DIR, 'shots');
const RECORRIDOS = path.join(DIR, 'recorridos');
for (const carpeta of [SHOTS, RECORRIDOS])
  fs.mkdirSync(carpeta, { recursive: true });
const leer = (...ruta) =>
  JSON.parse(fs.readFileSync(path.join(RAIZ, ...ruta), 'utf8'));

module.exports = {
  RAIZ,
  DIR,
  SHOTS,
  RECORRIDOS,
  /** QA-DOCS33 y sus personas: lo escribe `seed-33.ts`. */
  get company() {
    return leer('company.json');
  },
  /** QA-CONTA33 y QA-CONTA33P: lo escribe `contabilidad/crear-empresas.ts`. */
  get empresas() {
    return leer('contabilidad', 'datos', 'empresas.json');
  },
};
