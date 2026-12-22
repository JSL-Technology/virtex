#!/usr/bin/env node
/**
 * Comprueba la frontera entre módulos declarada en `module-boundaries.config.mjs`.
 *
 * ## Qué comprueba
 *
 * Ocho familias de violación, todas medidas sobre los imports reales del árbol:
 *
 * 1. `forbidden-dependency` — una arista hacia un módulo que el DAG no permite.
 * 2. `module-cycle` — A ↔ B. Ninguno se extrae sin el otro.
 * 3. `private-import` — import de `entities/`, `services/`, `dto/`… de otra carpeta. Acoplarse al
 *    interior de otro módulo es acoplarse a algo que su dueño tiene derecho a cambiar sin avisar.
 * 4. `foreign-entity-registration` — `forFeature([X])` con `X` de otro dueño: repositorio directo
 *    sobre la tabla ajena, que es la negación de «una tabla, un dueño».
 * 5. `cross-module-transaction` — pasar un `EntityManager` o un `QueryRunner` a un servicio de otro
 *    módulo. Una transacción que abarca dos dueños es el bloqueo más duro para separarlos: dos
 *    bases de datos no comparten un `BEGIN`.
 * 6. `forward-ref` — `forwardRef` en un `@Module`. No resuelve el ciclo; lo esconde del compilador
 *    dejándolo intacto en el grafo de despliegue.
 * 7. `folder-private-import` — import del interior de una carpeta `strict` de `FOLDER_BOUNDARIES` desde
 *    otra carpeta del mismo módulo, o del interior de otra carpeta desde una `strict`. El par es de
 *    carpetas: mide lo que el grafo por módulo no ve (ADR-0039 §4).
 * 8. `folder-forbidden-dependency` — import, por cualquier ruta, desde una carpeta que
 *    `FOLDER_BOUNDARIES[x].notImportedBy` excluye: el control-plane no consulta a la celda (ADR-0031 §3).
 *
 * ## Cómo falla (el trinquete)
 *
 * El proyecto arranca con miles de violaciones, así que un fallo binario sería un gate que nadie
 * puede pasar y que por lo tanto se desactiva en una semana. En su lugar, `module-boundaries.baseline.json`
 * registra cuántas violaciones de cada tipo hay por par de módulos, y este verificador falla si
 * **alguna cuenta sube** o aparece un par nuevo. Bajar es gratis; subir cuesta el build.
 *
 * `--update` reescribe el baseline. Solo debe usarse cuando las cuentas bajan, y se comprueba clave
 * por clave: antes bastaba con que el TOTAL no subiera, así que una clave podía empeorar mientras
 * otra mejoraba más, y la subida quedaba escrita sin que nadie la pidiera (ADR-0039 §5).
 *
 * Una subida deliberada exige `--force --reason "<motivo que cite un ADR>"`. El motivo, la fecha y
 * las claves que subieron quedan en `history`, dentro del propio baseline: una excepción a un
 * trinquete sin rastro escrito es la forma más barata de que el trinquete deje de existir.
 *
 * `--report` imprime el detalle completo con archivo y línea, sin fallar. Es el modo para trabajar
 * sobre una fase concreta.
 *
 * ## Por qué los `.spec.ts` se cuentan aparte
 *
 * El DAG existe para responder una pregunta: ¿se puede extraer este módulo? Un archivo de prueba no
 * se despliega, así que no cambia la respuesta — contarlo junto al código de producción no es más
 * estricto, es medir otra cosa, y además hace imposible llevar la cifra de producción a cero.
 *
 * Una prueba de integración cruza módulos **por definición**: eso es lo que integra. Las 32 suites
 * con `describeWithDb` de este repositorio ejercitan el ciclo completo de una factura o un cierre, y
 * prohibirles ver dos módulos sería prohibir la prueba de integración.
 *
 * Así que van a sus propias claves, con sufijo `:spec`, y tienen su propio trinquete. Cuando los
 * módulos sean proyectos Nx, estas pruebas serán un proyecto aparte con su propio tag —que es la
 * forma canónica de decir lo mismo— y este sufijo desaparece.
 *
 * ## Dónde está cada parte
 *
 * Este archivo solo arranca. El verificador vive en `boundaries/`, una pieza por pregunta, y cada
 * una tiene sus pruebas con árboles de ejemplo (`boundaries/*.test.mjs`, que `npm run
 * verify:boundaries` ejecuta antes de medir):
 *
 * - `source.mjs`: qué archivos se miden, en qué orden, y la huella del árbol;
 * - `extract.mjs`: los hechos de cada archivo (imports, entidades, `forFeature`, transacciones
 *   entregadas, `forwardRef`), sin interpretar la frontera;
 * - `model.mjs`: la configuración convertida en un modelo de datos;
 * - `rules.mjs`: las reglas, que interpretan los hechos con el modelo;
 * - `ratchet.mjs`: el baseline, clave por clave, y su historial;
 * - `rekey.mjs`: la correspondencia entre dos mediciones del mismo árbol;
 * - `cli.mjs`: las opciones y la salida.
 *
 * ## Cambiar de medida sin cambiar el código (ADR-0044 §4)
 *
 * Si cambia el modelo (contextos, DAG, superficie pública) o el lector, las claves del baseline cambian
 * sin que nadie haya tocado la aplicación. Ese cambio no se escribe con `--force`: se explica.
 *
 * 1. Con el código de antes, `--json <instantánea>` guarda la medición: la huella del árbol, el lector,
 *    el modelo y cada violación con su identidad (regla, archivo, línea y especificador).
 * 2. Con el de ahora, `--rekey-from <instantánea>` compara instancia por instancia y muestra cuántas se
 *    reclavean, cuántas se miden por primera vez y cuántas dejan de medirse, con su motivo.
 * 3. Con `--update --reason "ADR-…" --rekey-name <nombre>` publica la correspondencia en
 *    `module-boundaries.rekeys/` y reescribe el baseline con una entrada de historial que la cita.
 *
 * Se niega si el árbol no es el mismo, si la instantánea no es la medición del baseline, si cambian a la
 * vez el modelo y el lector, o si queda una diferencia sin explicar.
 */
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import * as config from './module-boundaries.config.mjs';
import { run } from './boundaries/cli.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

process.exitCode = run({
  argv: process.argv.slice(2),
  appRoot: join(HERE, '..', '..', 'apps', 'backend', 'api', 'src', 'app'),
  baselinePath: join(HERE, 'module-boundaries.baseline.json'),
  config,
});
