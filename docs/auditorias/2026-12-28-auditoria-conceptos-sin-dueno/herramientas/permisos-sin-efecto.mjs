/**
 * Permisos que el editor de roles ofrece y ninguna ruta del servidor pide.
 *   node permisos-sin-efecto.mjs            (desde la raíz del repositorio)
 *
 * Un permiso «hace algo» si el servidor lo nombra fuera del catálogo, de los roles de fábrica y de las pruebas. Que lo nombre
 * solo el cliente no basta: esconde un botón, y la puerta sigue decidiendo por otro permiso.
 */
import fs from 'node:fs';
import path from 'node:path';

const CATALOGO = 'libs/shared/types/src/lib/permissions';
const NO_CUENTA = /\.spec\.ts$|\/testing\/|\/migrations\/|config\/roles\.config\.ts$/;

function archivos(raiz, extension) {
  return fs.readdirSync(raiz, { recursive: true })
    .map((nombre) => path.join(raiz, nombre))
    .filter((ruta) => ruta.endsWith(extension) && !ruta.includes('node_modules') && fs.statSync(ruta).isFile());
}

const permisos = [];
for (const ruta of archivos(CATALOGO, '.permissions.ts')) {
  fs.readFileSync(ruta, 'utf8').split('\n').forEach((linea, indice) => {
    const hallado = linea.match(/^\s+([A-Z][A-Z0-9_]+):\s*'([a-z_]+:[a-z_]+)'/);
    if (hallado) permisos.push({ nombre: hallado[1], valor: hallado[2], donde: `${ruta}:${indice + 1}` });
  });
}

/** Todas las palabras de una carpeta, con el primer sitio donde aparece cada una. */
function palabras(raiz, extensiones) {
  const vistas = new Map();
  for (const extension of extensiones)
    for (const ruta of archivos(raiz, extension)) {
      if (NO_CUENTA.test(ruta)) continue;
      fs.readFileSync(ruta, 'utf8').split('\n').forEach((linea, indice) => {
        const codigo = linea.replace(/^\s*(\*|\/\/).*/, '');
        for (const palabra of codigo.match(/\b[A-Z][A-Z0-9_]{3,}\b|\b[a-z_]+:[a-z_]+\b/g) ?? [])
          if (!vistas.has(palabra)) vistas.set(palabra, `${ruta}:${indice + 1}`);
      });
    }
  return vistas;
}

const servidor = palabras('apps/backend/api/src', ['.ts']);
const cliente = palabras('apps/core/client-web/src', ['.ts', '.html']);
const caja = palabras('apps/pos/src', ['.ts', '.html']);
const en = (mapa, permiso) => mapa.get(permiso.nombre) ?? mapa.get(permiso.valor) ?? null;

const sinPuerta = permisos.filter((permiso) => !en(servidor, permiso));
console.log(`permisos del catálogo: ${permisos.length}`);
console.log(`ninguna ruta del servidor los pide: ${sinPuerta.length}`);
for (const permiso of sinPuerta)
  console.log(`  ${permiso.valor.padEnd(32)} ${permiso.donde}  cliente: ${en(cliente, permiso) ?? 'no'}  caja: ${en(caja, permiso) ?? 'no'}`);
