/**
 * El árbol que se mide: los archivos TypeScript de la aplicación, sus carpetas de primer nivel y una
 * huella que identifica su contenido.
 *
 * El orden es el de las rutas, no el del sistema de archivos. `readdirSync` devuelve el orden de cada
 * sistema (por hash en ext4, alfabético en APFS), y un informe o una correspondencia que cambia de
 * orden según la máquina no se puede comparar línea a línea.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative } from 'node:path';

/** Ruta con `/`, la forma en que se escriben las claves, los informes y las instancias. */
export const toPosix = (path) => path.split('\\').join('/');

const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Los `.ts` de producción y de prueba, sin declaraciones `.d.ts`, como rutas relativas a `appRoot`. */
export function listSourceFiles(appRoot) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) out.push(toPosix(relative(appRoot, full)));
    }
  };
  walk(appRoot);
  return out.sort(byPath);
}

/** Las carpetas de primer nivel: las unidades que los mapas de la configuración asignan. */
export function topLevelFolders(appRoot) {
  return readdirSync(appRoot)
    .filter((entry) => statSync(join(appRoot, entry)).isDirectory())
    .sort(byPath);
}

/** Ruta relativa → texto, leído una sola vez para todas las reglas. */
export function readSources(appRoot, files) {
  return new Map(files.map((file) => [file, readFileSync(join(appRoot, file), 'utf8')]));
}

/**
 * Huella del árbol medido: cambia si cambia la ruta o el contenido de cualquier archivo. Dos
 * mediciones solo se pueden comparar instancia por instancia si se hicieron sobre el mismo árbol.
 */
export function treeFingerprint(sources) {
  const hash = createHash('sha256');
  for (const [file, text] of [...sources].sort(([a], [b]) => byPath(a, b))) {
    hash.update(file).update('\0').update(createHash('sha256').update(text).digest('hex')).update('\n');
  }
  return hash.digest('hex');
}

/** Carpeta de primer nivel de una ruta relativa, o `null` si es un archivo de la raíz. */
export function folderOf(path, folders) {
  const slash = path.indexOf('/');
  const first = slash < 0 ? path : path.slice(0, slash);
  return folders.has(first) ? first : null;
}

/**
 * La ruta, relativa a la aplicación, a la que apunta un especificador relativo escrito en `file`.
 * `null` si sale de la aplicación (`libs/`, la raíz del repositorio): eso no es una frontera interna.
 */
export function resolveSpecifier(file, specifier) {
  const joined = posix.normalize(posix.join(posix.dirname(file), specifier)).replace(/\/+$/, '');
  if (joined === '..' || joined.startsWith('../')) return null;
  return joined === '.' ? '' : joined;
}
