# ADR-0045 · Ciclos entre carpetas, SQL sobre tablas ajenas, capas de la plataforma y tamaño de archivo

**Estado:** Aceptada · 2026-12-22
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0001](0001-registro-de-decisiones.md), [ADR-0008](0008-ddd-hexagonal-y-propiedad-de-datos.md), [ADR-0039](0039-reglas-de-frontera-revisadas.md), [ADR-0044](0044-medicion-del-verificador-de-fronteras.md); [guía 16 §4.6, §4.13, §4.14 y §4.15](../16-guia-de-modularizacion-y-buenas-practicas.md#415-reglas-de-frontera-revisadas)

Reemplaza las filas y los detalles de `folder-cycle`, `foreign-table-sql`, `oversized-file` y
`platform-layer` del ADR-0039 §3. Lo demás de ese ADR sigue igual.

## Contexto

El paso 4 del ADR-0039 §6 añade cuatro reglas. Antes de escribirlas se midió, con un borrador, lo que cada
una encontraría sobre `65de20da`. Tal como están definidas, las cuatro dejan algo sin ver o piden algo
imposible.

1. **`folder-cycle` solo mira pares A ↔ B.** Hay 42, los de la guía. Pero dentro de un mismo contexto hay
   además 48 ciclos de tres o más carpetas: 26 en `plataforma`, 14 en `identidad` y 8 en `ledger`. Al romper
   un par puede quedar uno más largo. Sin `journal-entries → accounting` seguiría
   `accounting → journal-entries → financial-reporting → accounting`, y nadie lo contaría.
2. **`platform-layer` calla sobre 13 de las 20 carpetas y coloca mal una.**
   - `contracts` no aparece, aunque `shared` implementa uno de sus contratos.
   - `currencies` solo podría depender de `common`, `config` e `i18n`. Pero tiene API con permisos, tareas
     programadas e implementa `ExchangeRates`. De las 54 violaciones, 44 serían suyas, y ninguna tendría
     solución sin sacar el módulo de su carpeta.
3. **`foreign-table-sql` solo mira el texto de la consulta, y no es la única forma de nombrar una tabla.**
   - 23 veces, el nombre de una tabla ajena se pasa como texto a una función que arma el SQL. El comentario de
     `assertTenantOwns` lo presenta como la forma de no importar la entidad «que `verify:boundaries`
     prohíbe»: la regla actual empuja a esquivarla.
   - Otras 5 veces va en un constructor de consultas (`.from('journal_entry_lines', …)`).
   - El nombre no basta para saber el dueño: hay una tabla `products` en `public` (inventario) y otra en
     `control_plane` (el catálogo comercial).
   - 28 tablas y vistas de la base no tienen entidad. Una lista escrita a mano no dice si está completa.
4. **`oversized-file` no mide una dependencia,** y su alcance es menor que el de la guía 16 §4.14, que dice
   «ningún archivo de producción». Pasan de 600 líneas 71 archivos: 46 del backend, 22 del cliente web y 3 de
   `apps/pos`, `apps/ai-engine` y `libs/shared`. Uno de ellos es una migración ya aplicada, que no se puede
   dividir.

## Decisión

### 1. `folder-cycle`: todos los ciclos de un contexto

- **Cuenta todo par A ↔ B** entre carpetas, sean o no del mismo contexto.
- **Y todo ciclo de tres o más carpetas del mismo contexto.** Entre contextos no hace falta: el grafo de
  destino no tiene ciclos, así que uno que cruce contextos contiene una arista prohibida, y
  `forbidden-dependency` ya la cuenta.
- **Cada ciclo es una entrada, con su recorrido en la clave.** Quitar un import nunca crea un ciclo, así que
  la línea base puede bajar por cualquier lado. Añadir uno que cierre un ciclo siempre crea una clave nueva.
- **Solo con imports de producción,** como `module-cycle`.

Primera medición: 90, los 42 pares y los 48 ciclos largos.

### 2. `platform-layer`: una tabla para las 20 carpetas

«Base» significa `config`, `i18n`, `common`, `contracts`, `security` y `shared`.

| Carpeta | Puede depender de |
| --- | --- |
| `config`, `i18n` | Ninguna otra carpeta de la plataforma |
| `common` | `config`, `i18n` |
| `contracts` | `i18n`, `common` |
| `markets` | `config`, `i18n`, `common` |
| `security` | `config`, `i18n`, `common`, `contracts` |
| `shared` | `config`, `i18n`, `common`, `contracts`, `security` |
| `cache`, `geo`, `health`, `mail`, `metrics`, `search`, `storage` | Base |
| `currencies`, `database` | Base y `markets` |
| `audit` | Base y `storage` |
| `queues`, `websockets` | Base y `cache` |
| `core` | `common`, hasta que desaparezca (guía 16 §4.6) |

- **`contracts` va debajo de quien lo implementa.** Un contrato no conoce a sus implementaciones ni los datos
  de un país.
- **`currencies` es un módulo de la plataforma, no una capa de base.** Lo que sí es de base es el catálogo
  ISO 4217: lo usa `common/money.ts`. Por eso `common → currencies` sigue siendo una violación, y se resuelve
  bajando el catálogo a `common`.
- **La tabla vive en `PLATFORM_DEPENDENCIES`,** y se comprueba como el grafo de contextos: exacta para las
  carpetas de `plataforma` y sin ciclos.
- **Es una regla de imports:** las pruebas cuentan en su clave `:spec`, como en las demás.

Primera medición: 9, y 3 en pruebas.

### 3. `foreign-table-sql`: nombrar la tabla de otra carpeta

**Qué cuenta.** Que un archivo de producción nombre una tabla de otra carpeta para leerla o escribirla:

- en un texto SQL, detrás de `FROM`, `JOIN`, `INTO`, `UPDATE`, `USING`, `TRUNCATE`, `LOCK TABLE` o
  `REFRESH MATERIALIZED VIEW`;
- en un constructor de consultas o un repositorio que se pide por nombre;
- en la llamada a una función que recibe el nombre y arma el SQL. Esas funciones se declaran en
  `TABLE_NAME_RECEIVERS`.

**Cómo cuenta.**

- **Una vez por consulta y tabla.** El informe dice si la lee o la escribe.
- **El dueño es la carpeta que declara la tabla** con `@Entity`, `@ViewEntity` o `@JoinTable`, con su esquema.
  Una tabla con dos dueños es un error de configuración.
- **Un nombre que no se puede leer cuenta.** Si se interpola y el archivo no dice cuál es, la entrada va a
  `(tabla interpolada)`. Una función nueva que reciba nombres de tabla aparece ahí hasta que se declara; desde
  entonces cuentan sus llamadas.
- **No cuentan** las migraciones, `database/` ni las pruebas.

**Las tablas sin entidad** están en `TABLES_WITHOUT_ENTITY`, con su dueño y su motivo.

**La base de datos dice si el catálogo está completo.** `npm run verify:table-owners` lo compara con una base
recién migrada, y corre en CI. Falla si:

- una tabla o una vista no tiene dueño;
- una entrada de la lista ya no existe;
- una entidad declara una tabla que ninguna migración crea. Hoy hay una, `sales_cube_view`, el fallo IA-B05
  de la [auditoría de noviembre](../../auditorias/2026-11-07-auditoria-madurez-construccion-produccion/modulos/bi-dashboard-overview-reports.md).
  Queda anotada con su motivo hasta que el frente de lectura la resuelva (guía 16 §4.13).

Primera medición: 407 en 162 pares de carpetas. Son 373 en SQL (20 escriben), 23 por una función, 5 por un
constructor de consultas y 6 interpoladas. Cruzan de contexto 320.

### 4. `oversized-file`: un verificador propio

- **Su orden es `npm run verify:file-size`,** con su línea base. No mide una dependencia y abarca varias
  aplicaciones.
- **Alcance:** el código de producción de `apps/` y `libs/`: `.ts`, `.js`, `.mjs`, `.cjs`, `.html`, `.scss`,
  `.css` y `.py`. Un componente de Angular se reparte en tres archivos. Medir solo el `.ts` premiaría mover
  líneas a la plantilla, y medir solo la web, moverlas a una librería.
- **Un archivo de la línea base no puede crecer, y uno nuevo no puede pasar de 600.**
- **Un archivo se exime solo con `file-size-allow: <motivo>`** en su primer comentario, y cada medición lista
  los eximidos. Hoy lo usa uno, la migración `InvoicingOverhaul`: una migración aplicada no se reescribe.

Primera medición: 70 archivos.

### 5. Líneas base

- **Las tres reglas de frontera van en `module-boundaries.baseline.json`,** cada una con sus claves. Cada clave
  es su propio trinquete, así que ninguna regla compensa a otra.
- **La primera medición de cada regla entra con `--force --reason`** en su propio commit. El historial guarda
  las claves que suben, y todas deben ser de la regla nueva.

### 6. Orden

Cada paso es un commit propio, con sus pruebas, su línea base y el [capítulo 03](../03-dominios-y-contextos.md)
actualizado:

1. `folder-cycle` y `platform-layer`.
2. `foreign-table-sql` y `verify:table-owners`.
3. `oversized-file`.

## Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| Contar cada arista que está dentro de un ciclo | 44 carpetas forman hoy un solo nudo. Una dependencia nueva y correcta entre dos de ellas contaría como violación. |
| Contar también los ciclos largos entre contextos | Con ese nudo son incontables, y cada uno contiene una arista prohibida que ya se cuenta. |
| Contar solo los ciclos largos sin atajos | Al quitar un atajo aparecería uno «nuevo»: mejorar el código haría fallar el trinquete. |
| Dejar `currencies` como capa de base | Una regla que no puede llegar a cero acaba ignorada. |
| Detectar solo el SQL que se pasa a `query()` | Muchos trozos viven en constantes y funciones, lejos de la llamada. |
| Usar en el verificador el analizador de PostgreSQL | No lee trozos de consulta ni interpolaciones. Se usó como contraste (§«Cómo se verifica»). |
| Deducir qué funciones reciben un nombre de tabla | Hay que seguir el valor entre archivos. Declararlas es una línea, y olvidarse no esconde nada: la consulta cuenta como interpolada. |
| Sacar las tablas de las migraciones, sin base de datos | Varias se crean con nombres interpolados. La base es la verdad, y CI ya levanta una. |
| `max-lines` de ESLint para el tamaño | No tiene línea base por archivo ni cubre plantillas, estilos y Python. |

## Consecuencias

- **La línea base sube de 1.881 a 2.390 sin que el código empeore:** 90 ciclos, 12 violaciones de capa y 407
  accesos a tablas ajenas que ya existían.
- **Se cierra una forma de esquivar la frontera.** Cambiar un import por el nombre de la tabla ya no baja la
  cuenta: pasa de una regla a otra.
- **Cada frente ve sus tablas.** El de lectura empieza con la lista de lo que lee de cada dueño, y termina con
  ella en cero (guía 16 §4.13).
- **Límites conocidos.** No se mide el SQL que vive dentro de la base (funciones y disparadores creados por
  migraciones), ni el del motor de IA en Python, que lee solo sus vistas `ai_src_*` y tiene su propia prueba de
  contrato.

## Estado en el código

- **Paso 1, hecho.** `folder-cycle` y `platform-layer`:
  - la línea base pasa de 1.881 a 1.983, y las claves que suben son solo de las dos reglas: 90 ciclos, 9
    violaciones de capa y 3 en pruebas;
  - de cada ciclo, el informe dice cuántos imports tiene cada tramo y dónde está el primero;
  - una prueba exige que la tabla de capas de [03 §3](../03-dominios-y-contextos.md) sea la de la
    configuración.
- **Paso 2, hecho.** `foreign-table-sql` y `verify:table-owners`:
  - **La línea base pasa de 1.983 a 2.374,** y solo suben claves de la regla: 391 en 161 pares de carpetas.
    Son 306 entre contextos, 79 dentro de uno y 6 nombres que el archivo no dice, los seis de
    `relationship-map`. Escriben 11; las demás leen.
  - **Son 16 menos que en el borrador** (§3): estaban en código de prueba, que ya no cuenta
    ([ADR-0046](0046-el-apoyo-de-pruebas-es-codigo-de-prueba.md)). Otras 3 dejaron de contarse dos veces, y
    aparecieron 3 que el borrador no veía, dos de ellas por el nombre de la entidad.
  - **Una entidad sin el nombre de su tabla no deja medir.** Ocho lo dejaban al ORM. Repetir aquí su regla de
    nombres ataría el catálogo a la versión del ORM, y con ella renombrar una clase ya renombraba su tabla.
    Ahora lo escriben, con el mismo nombre: la base no cambia.
  - **El catálogo cubre las 283 tablas y vistas** de una base recién migrada.
  - **El lector definitivo da las mismas tablas que PostgreSQL** en las 1.269 consultas sin interpolar que su
    analizador admite.
  - **Límite: las relaciones declaradas por nombre** (`@ManyToOne('Organization')`). De las 72 que apuntan a
    otra carpeta, 66 no las ve ninguna regla. Declaran la clave foránea, y ninguna consulta de producción carga
    una sin importar también una entidad. Las lista el inventario de acoplamiento (guía 16 §11), en su sección E.
- **Paso 3, hecho.** `verify:file-size`:
  - **Entran 70 archivos,** los de la primera medición. La migración `InvoicingOverhaul` se exime en su primera
    línea.
  - **El código de prueba** es el del [ADR-0046](0046-el-apoyo-de-pruebas-es-codigo-de-prueba.md), más las formas que
    solo usan otras aplicaciones: `*.test.js`, `tests/` y `test-setup.ts`.
  - **Una exención que no vale no deja medir:** la que no dice el motivo, la que no está en el primer comentario y la
    de un archivo que ya cabe. Si esta última se quedara, el archivo podría volver a crecer sin que nadie lo viera.
  - **El gobierno de la línea base** (ADR-0039 §5) es una pieza común, `tools/verify/support/ratchet.mjs`: los dos
    verificadores exigen lo mismo para subir.

## Cómo se verifica

- **Pruebas del verificador** con árboles de ejemplo: un ciclo de cada longitud y el que queda al romper un par;
  cada capa; cada forma de nombrar una tabla, y los textos que parecen SQL y no lo son; un archivo que crece,
  uno nuevo y uno eximido.
- **Contraste con PostgreSQL,** hecho una vez con el borrador del lector de SQL. En 1.278 consultas sin
  interpolar, 1.276 dan las mismas tablas que el analizador de PostgreSQL. Las otras dos difieren en el alias
  de un `FOR UPDATE OF`, que no es una tabla.
- **`npm run verify:table-owners`** en CI, contra la base que crean las migraciones.
