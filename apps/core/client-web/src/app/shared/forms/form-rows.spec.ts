import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * La fila que se ve es la línea que se guarda.
 *
 * `[formGroupName]="i"` busca su control una sola vez, cuando nace la fila. Con `track $index`
 * Angular conserva la fila aunque la línea de esa posición ya sea otra, y la deja escribiendo en
 * una línea que el documento ya no tiene. En catorce pantallas eso significaba tres cosas (H-09):
 * quitar la segunda línea de tres borraba de la vista la tercera; un cobro de 300 mostraba «3» en
 * la factura a la que aplicaba 118; y lo que se corregía en una factura creada desde una orden no
 * se enviaba.
 *
 * Seguir la línea misma (`track line`) hace nacer una fila nueva con cada línea nueva. No hay lista
 * de excepciones: una fila que nombra su control por posición nunca puede seguirse por posición.
 */
const APP_SOURCE = join(__dirname, '..', '..');

interface Loop {
  line: number;
  header: string;
  /** Lo que sigue a `track`, sin espacios sobrantes. */
  track: string;
  body: string;
}

/** Desde el `open` de `start`, el índice justo después de su cierre. */
function closing(
  code: string,
  start: number,
  open: string,
  close: string,
): number {
  let depth = 0;
  for (let index = start; index < code.length; index++) {
    if (code[index] === open) depth++;
    else if (code[index] === close && --depth === 0) return index + 1;
  }
  return code.length;
}

function loopsIn(code: string): Loop[] {
  const loops: Loop[] = [];
  for (
    let at = code.indexOf('@for (');
    at >= 0;
    at = code.indexOf('@for (', at + 1)
  ) {
    const headerEnd = closing(code, at, '(', ')');
    const header = code.slice(code.indexOf('(', at) + 1, headerEnd - 1);
    const bodyStart = code.indexOf('{', headerEnd);
    loops.push({
      line: code.slice(0, at).split('\n').length,
      header: header.replace(/\s+/g, ' ').trim(),
      track: (header.split(/;\s*track\s+/)[1] ?? '').split(';')[0].trim(),
      body: code.slice(bodyStart, closing(code, bodyStart, '{', '}')),
    });
  }
  return loops;
}

/** Los nombres que tiene la posición dentro del bucle: `$index` y los que le dé `let i = $index`. */
function positionNames(loop: Loop): string[] {
  const renamed = loop.header.match(/(\w+)\s*=\s*\$index/);
  return renamed ? ['$index', renamed[1]] : ['$index'];
}

function namesControlsByPosition(loop: Loop): boolean {
  return positionNames(loop).some(
    (name) =>
      loop.body.includes(`[formGroupName]="${name}"`) ||
      loop.body.includes(`[formControlName]="${name}"`),
  );
}

function offendersIn(code: string): Loop[] {
  return loopsIn(code).filter(
    (loop) =>
      namesControlsByPosition(loop) && positionNames(loop).includes(loop.track),
  );
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(html|ts)$/.test(entry.name) && !entry.name.endsWith('.spec.ts')
      ? [path]
      : [];
  });
}

describe('las filas de un formulario con líneas', () => {
  const files = sourceFiles(APP_SOURCE).map((path) => ({
    path: relative(APP_SOURCE, path),
    code: readFileSync(path, 'utf8'),
  }));

  it('siguen a su línea, no a su posición', () => {
    const offenders = files.flatMap(({ path, code }) =>
      offendersIn(code).map(
        (loop) => `${path}:${loop.line} → @for (${loop.header})`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('se han leído de verdad', () => {
    // Sin esto, un fallo al leer las plantillas dejaría pasar la prueba con cero filas.
    const rows = files.flatMap(({ code }) =>
      loopsIn(code).filter(namesControlsByPosition),
    );
    expect(rows.length).toBeGreaterThanOrEqual(15);
  });

  it('distingue la fila que se queda atrás de la que sigue a su línea', () => {
    const row =
      '<tr [formGroupName]="i"><td><input formControlName="amount" /></td></tr>';
    expect(
      offendersIn(
        `@for (line of lines.controls; track $index; let i = $index) { ${row} }`,
      ),
    ).toHaveLength(1);
    expect(
      offendersIn(
        `@for (line of lines.controls; track i; let i = $index) { ${row} }`,
      ),
    ).toHaveLength(1);
    expect(
      offendersIn(
        '@for (a of aliases.controls; track $index) { <input [formControlName]="$index" /> }',
      ),
    ).toHaveLength(1);
    expect(
      offendersIn(
        `@for (line of lines.controls; track line; let i = $index) { ${row} }`,
      ),
    ).toHaveLength(0);
    // Una fila que recibe su grupo entero, en vez de nombrarlo por posición, se actualiza sola.
    expect(
      offendersIn(
        '@for (line of lines.controls; track $index) { <tr [formGroup]="line"></tr> }',
      ),
    ).toHaveLength(0);
  });
});
