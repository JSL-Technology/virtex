#!/usr/bin/env node
/**
 * Comprueba la frontera entre contextos y entre carpetas declarada en `module-boundaries.config.mjs`
 * (ADR-0039, ADR-0044, ADR-0045, ADR-0046).
 *
 * ## Qué comprueba
 *
 * Antes de medir, dos cosas. Que la configuración describe el árbol: los dos mapas de carpetas son exactos, los
 * grafos de destino no tienen ciclos y las piezas de construcción existen. Y que todo el código se puede leer:
 * un archivo con un error de sintaxis, un `forFeature` sin la lista escrita en la llamada, una entidad que no
 * escribe el nombre de su tabla o un archivo de producción que importa código de prueba mediría de menos sin
 * avisar. Y una tabla con dos dueñas, a quién se le lee. Después, once familias de violación.
 *
 * Seis se miden entre **contextos** (`CONTEXT_OF_FOLDER`):
 *
 * 1. `forbidden-dependency` — una arista hacia un contexto que el DAG (`CONTEXT_DEPENDENCIES`) no permite.
 * 2. `module-cycle` — A ↔ B. Ninguno se extrae sin el otro.
 * 3. `private-import` — import del interior de otra carpeta: ni lo que publica (`PUBLIC_SURFACE`) ni una pieza
 *    de construcción (`BUILDING_BLOCKS`). Acoplarse al interior de otro es acoplarse a algo que su dueño
 *    tiene derecho a cambiar sin avisar.
 * 4. `foreign-entity-registration` — `forFeature([X])` con `X` de otro dueño: repositorio directo
 *    sobre la tabla ajena, que es la negación de «una tabla, un dueño».
 * 5. `cross-module-transaction` — entregar un `EntityManager` o un `QueryRunner` a código de otro contexto,
 *    sea un servicio, una función, un método estático o un constructor. Una transacción que abarca dos
 *    dueños es el bloqueo más duro para separarlos: dos bases de datos no comparten un `BEGIN`.
 * 6. `forward-ref` — `forwardRef` en un `@Module`. No resuelve el ciclo; lo esconde del compilador
 *    dejándolo intacto en el grafo de despliegue.
 *
 * Y cinco, entre **carpetas**, aunque sean del mismo contexto:
 *
 * 7. `folder-private-import` — import del interior de una carpeta `strict` (`FOLDER_BOUNDARIES`) desde otra del
 *    mismo contexto, o del interior de otra desde una `strict`.
 * 8. `folder-forbidden-dependency` — import, por cualquier ruta, desde una carpeta que
 *    `notImportedBy` excluye: el control-plane no consulta a la celda (ADR-0031 §3).
 * 9. `folder-cycle` — A ↔ B entre dos carpetas cualesquiera y, dentro de un contexto, también los ciclos de
 *    tres o más. Romper un par puede dejar uno más largo, y sin contarlo parecería resuelto. Cada ciclo es
 *    una clave con su recorrido, y el detalle dice cuántos imports tiene cada tramo: por ahí se corta.
 * 10. `platform-layer` — una carpeta de la plataforma que importa otra que su capa no permite
 *    (`PLATFORM_DEPENDENCIES`).
 * 11. `foreign-table-sql` — nombrar la tabla de otra carpeta, para leerla o escribirla, en un texto SQL, en un
 *    constructor de consultas, al pedir un repositorio o en la llamada a una función que recibe el nombre
 *    (`TABLE_NAME_RECEIVERS`). Es la misma dependencia que importar su entidad, sin que el compilador la vea.
 *    Un nombre que el archivo no dice cuenta como `(tabla interpolada)`. No cuentan las pruebas ni la carpeta
 *    que crea el esquema (`SCHEMA_FOLDER`).
 *
 * ## Cómo falla (el trinquete)
 *
 * El proyecto arranca con miles de violaciones, así que un fallo binario sería un gate que nadie
 * puede pasar y que por lo tanto se desactiva en una semana. En su lugar, `module-boundaries.baseline.json`
 * registra cuántas violaciones de cada tipo hay por par de contextos, y este verificador falla si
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
 * `--report` añade el detalle: cuántas salen de cada contexto y carpeta, cuántas entran y cuántos ciclos pasan
 * por ellos, y cada regla por par de contextos y de carpetas, con archivo y línea. Es el modo para trabajar
 * sobre un frente concreto. Recorta las listas largas; enteras están en el inventario
 * (`npm run architecture:coupling-inventory`), con la ficha de cada carpeta.
 *
 * ## Por qué el código de prueba se cuenta aparte
 *
 * El DAG existe para responder una pregunta: ¿se puede extraer este módulo? Un archivo de prueba no
 * se despliega, así que no cambia la respuesta — contarlo junto al código de producción no es más
 * estricto, es medir otra cosa, y además hace imposible llevar la cifra de producción a cero.
 *
 * Lo es un `.spec.ts`, un `.testing.ts` y todo lo que hay en una carpeta `testing/` (`TEST_FILES`, ADR-0046).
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
 * - `syntax.mjs`: el árbol de sintaxis de cada archivo, leído con el compilador de TypeScript, y sus nombres;
 * - `transactions.mjs`: qué argumento entrega la transacción del llamador;
 * - `texts.mjs`: los textos de un archivo, enteros aunque estén escritos en trozos;
 * - `sql.mjs`: qué tablas nombra un texto y cuáles escribe;
 * - `receivers.mjs`: las funciones que reciben el nombre de una tabla y arman el SQL;
 * - `tables.mjs`: qué tablas declara cada archivo y cuáles nombra, por cualquiera de esas vías;
 * - `extract.mjs`: los hechos de cada archivo (imports, entidades y sus relaciones por nombre, `forFeature`,
 *   transacciones entregadas, `forwardRef`, tablas), sin interpretar la frontera;
 * - `owners.mjs`: de quién es cada tabla. Lo usa también `verify:table-owners`, que lo compara con la base;
 * - `graph.mjs`: los ciclos de un grafo, sea de contextos, de carpetas o de capas;
 * - `model.mjs`: la configuración convertida en un modelo de datos, y lo que se rechaza de ella;
 * - `rules.mjs`: las reglas, que interpretan los hechos con el modelo;
 * - `ratchet.mjs`: el baseline, clave por clave, y su historial;
 * - `rekey.mjs`: la correspondencia entre dos mediciones del mismo árbol;
 * - `grouping.mjs`: las violaciones por contexto, por carpeta y por par, que presentan los dos siguientes;
 * - `report.mjs`: el informe de `--report`;
 * - `cards.mjs` e `inventory.mjs`: la ficha de cada carpeta y el inventario de `coupling-inventory.mjs`;
 * - `cli.mjs`: las opciones y la salida.
 *
 * ## Cambiar de medida sin cambiar el código (ADR-0044 §4)
 *
 * Si cambia el modelo (contextos, DAG, capas, superficie pública) o el lector, las claves del baseline cambian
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
