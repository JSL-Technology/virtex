#!/usr/bin/env node
/**
 * Un archivo de producción no pasa de 600 líneas (guía 16 §4.14, ADR-0045 §4).
 *
 * Un archivo así casi siempre hace varias cosas: un servicio con diez casos de uso, una entidad con varios conceptos
 * dentro. El límite no arregla eso, pero impide que siga creciendo sin que nadie lo decida.
 *
 * ## Qué mide
 *
 * El código de producción de `apps/` y `libs/`: `.ts`, `.js`, `.mjs`, `.cjs`, `.html`, `.scss`, `.css` y `.py`. Las
 * plantillas y los estilos cuentan porque un componente de Angular se reparte en tres archivos: medir solo el `.ts`
 * premiaría mover líneas a la plantilla. El código de prueba no cuenta.
 *
 * ## Cómo falla (el trinquete)
 *
 * `file-size.baseline.json` guarda las líneas de cada archivo que ya pasaba del límite. Falla si uno de ellos crece o
 * si otro pasa del límite. Un archivo que se mueve es otro archivo: si sigue siendo demasiado grande, se divide.
 *
 * - `--update` fija lo que ha bajado.
 * - Una subida deliberada exige `--force --reason "<motivo que cite un ADR>"`, y queda en `history` (ADR-0039 §5).
 *
 * ## Cómo se exime un archivo
 *
 * Con `file-size-allow: <motivo>` en su primer comentario. Cada medición lista los eximidos. Falla si no dice el
 * motivo, si está en otro sitio o si el archivo ya no pasa del límite.
 *
 * Aquí solo se arranca: `file-size/measure.mjs` mide, `file-size/cli.mjs` compara e informa, y las dos tienen sus
 * pruebas, que `npm run verify:file-size` ejecuta antes de medir.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './file-size/cli.mjs';

const here = dirname(fileURLToPath(import.meta.url));

process.exitCode = run({
  argv: process.argv.slice(2),
  root: join(here, '..', '..'),
  baselinePath: join(here, 'file-size.baseline.json'),
});
