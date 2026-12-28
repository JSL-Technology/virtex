/**
 * Qué tablas de una empresa dejan rastro de quién las cambió.
 *   node rastro.mjs <tablas.txt>            (desde la raíz del repositorio)
 *
 * <tablas.txt> sale de tablas-de-empresa.sql. Una tabla deja rastro si está en `AUDITED_TABLES` o si el código que la escribe
 * llama a mano a la auditoría; lo segundo no se puede leer con seguridad de un archivo, así que se declara abajo con su sitio.
 */
import fs from 'node:fs';

const FUENTE = 'apps/backend/api/src/app/audit/financial-audit.subscriber.ts';
const codigo = fs.readFileSync(FUENTE, 'utf8');
const lista = codigo.slice(codigo.indexOf('const AUDITED_TABLES')).replace(/\/\/.*$/gm, '');
const auditadas = new Set([...lista.matchAll(/^\s+'([a-z_0-9]+)',/gm)].map((m) => m[1]));

const tablas = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map((linea) => {
  const [tabla, columnas, configurable] = linea.split('|');
  return { tabla, columnas: Number(columnas), autor: configurable };
});
const sin = tablas.filter((t) => !auditadas.has(t.tabla));
console.log(`tablas con empresa: ${tablas.length}; en AUDITED_TABLES: ${auditadas.size}; fuera: ${sin.length}`);
for (const nombre of auditadas) if (!tablas.some((t) => t.tabla === nombre)) console.log(`  auditada y sin columna de empresa: ${nombre}`);
for (const t of sin) console.log(`  ${t.tabla}\t${t.columnas} columnas\tguarda autor: ${t.autor || 'no'}`);
