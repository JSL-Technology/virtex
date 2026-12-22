# ADR-0044 · Medición del verificador de fronteras

**Estado:** Aceptada · 2026-12-22 · para quién es la superficie de pruebas (§1), en [ADR-0046](0046-el-apoyo-de-pruebas-es-codigo-de-prueba.md)
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0001](0001-registro-de-decisiones.md), [ADR-0008](0008-ddd-hexagonal-y-propiedad-de-datos.md), [ADR-0033](0033-outbox-inbox-y-unidad-de-trabajo.md), [ADR-0039](0039-reglas-de-frontera-revisadas.md); [guía 16 §4.6, §4.15 y §4.18](../16-guia-de-modularizacion-y-buenas-practicas.md#415-reglas-de-frontera-revisadas)

Reemplaza una parte de dos ADR; lo demás de ellos sigue igual:

- del ADR-0039, qué es la superficie pública (§2) y la última viñeta de §5, sobre reclavear la línea base;
- del ADR-0033 §1.4, el alcance de la regla `entity-manager-in-contract`.

## Contexto

El paso 3 del ADR-0039 §6 mide las fronteras por contexto. Al prepararlo aparecieron cuatro defectos de la
propia medición. Las cifras son del 2026-12-22, sobre `fa48224a`.

1. **La plataforma está exenta en bloque.** El ADR-0039 §2 solo admite la superficie pública de cada
   contexto, pero la configuración exime a toda la plataforma, y ese contexto incluye carpetas con dominio o
   estado propios: `audit`, `storage`, `mail`, `currencies`…
   - Con la exención, 90 imports del interior de `audit` que hoy se miden saldrían de la línea base sin que
     nadie los corrigiera. La guía 16 §4.18 pide justo lo contrario: que nadie importe `audit/entities/`.
   - Otros 145 hacia el resto de esas carpetas seguirían sin verse.
2. **El lector son expresiones regulares.**
   - No ve 65 de las 254 entidades, entre ellas `Account`, `Customer`, `Invoice` y `Organization`: un
     paréntesis dentro de un decorador (`@Check(...)`) corta el patrón. Por eso faltan 22 registros de
     entidades de otro contexto.
   - Toma como comentario el `/*` de una cadena. Hay 61 literales así.
3. **La transacción compartida se reconoce por el nombre de la variable, y solo si la recibe un servicio.**
   - Siete entregas reales no se cuentan: la variable se llama `m` (`organizations.service.ts:463`), la
     inyección es opcional (`rejections?: …`) o el patrón ya tomó la llamada como parte de otra.
   - Ocho entradas no son ninguna: pasan el gestor global (`this.dataSource.manager`), que no comparte
     transacción, o el patrón toma el nombre de la llamada siguiente.
   - 112 llamadas entregan la transacción a una **función** de otro contexto (`organizationToday(manager, …)`,
     `resolvePostingPeriod(manager, …)`). La regla no las ve: bastaría cambiar un servicio por una función
     para «cumplirla».
4. **La regla para reclavear no se puede cumplir.** El ADR-0039 §5 pide que ninguna clave nueva supere la
   suma de las viejas de las que procede. Al medir por contexto la superan 82 de 266, y 63 no tienen ninguna
   clave vieja. Son imports entre carpetas que compartían grupo, como `invoices → einvoicing`: lo que el
   ADR-0039 quiere empezar a medir.

## Decisión

### 1. La superficie pública es de cada carpeta

**Piezas de construcción.** `common`, `shared`, `contracts`, `security`, `i18n` y `config` se importan por
ruta. Son código sin dueño de negocio, que corre en el proceso y en la base de quien lo usa.

Tres rutas de `shared` no lo son: `shared/statements`, `shared/document-sequences` y `shared/fiscal-clock`
son dominio, y la guía 16 §4.6 las saca de la plataforma. Cuentan como el interior de cualquier carpeta. Si
un frente encuentra otra, la añade con su ADR.

**Las demás carpetas de la plataforma publican como cualquier contexto:** `audit`, `cache`, `core`,
`currencies`, `database`, `geo`, `health`, `mail`, `markets`, `metrics`, `queues`, `search`, `storage` y
`websockets`. Tienen estado o un adaptador, y quien las usa depende de su puerto, no de su implementación
(ADR-0008, punto 4).

**Lo que publica una carpeta:**

| Superficie | Rutas | Para quién |
| --- | --- | --- |
| Pública | `<carpeta>` (su `index.ts`), `<carpeta>/<nombre>.module`, y `<carpeta>/contracts`, `ports` y `events` con lo que contienen | Todos |
| De pruebas | `<carpeta>/<nombre>.testing` y `<carpeta>/testing` | Solo los `.spec.ts` |

- **El índice raíz es el `exports` de la carpeta** (ADR-0039 §4). Hoy solo lo tiene `markets`, y ya es su
  única puerta de entrada ([ARQUITECTURA_MERCADOS §2.3](../../ARQUITECTURA_MERCADOS.md)).
- **La superficie de pruebas son los dobles que publica el dueño,** como `@nestjs/testing` o
  `@angular/core/testing`. Así, quien prueba contra otra carpeta no copia su interior.
- **Publicar algo es decisión del dueño, y no abre sus tablas.** `foreign-entity-registration` y
  `foreign-table-sql` miran quién declara la tabla, no por qué ruta se importa.

### 2. El lector es el compilador de TypeScript

- **Lee el árbol de sintaxis, sin comprobar tipos.** Los 2.521 archivos tardan unos 2,6 s.
- **Cuenta como import** todo lo que nombra otro archivo: `import`, `export … from`, `import x = require()`,
  `import()`, `require()` y `import('…').Tipo`. Un import de solo tipos cuenta: el tipo también es interior.
- **Lo que no se puede leer es un error, no una medición más baja:** un archivo con errores de sintaxis, un
  `forFeature` sin la lista escrita en la llamada, un `forwardRef` sin clase o dos entidades con el mismo
  nombre que el import no distingue.

### 3. Una transacción compartida es la que se entrega a código de otro contexto

- **Se reconoce por su declaración.** Lo es una variable con tipo `EntityManager` o `QueryRunner`, la que
  recibe la función de un `….transaction(…)`, la que nace de `createQueryRunner()`, el `manager` de un
  contexto que la lleva y un repositorio atado a ella. Si la declaración no dice el tipo, decide el nombre
  (`manager`, `em`, `tx`…). El gestor global no lo es.
- **Da igual qué la recibe:** un servicio, una función, un método estático o un constructor.
- **Entregarla a una pieza de construcción no cuenta:** corre en la base de quien la usa. `contracts` es una
  de ellas, y conserva la exención que ya tenía.
- **Lo que declara un contrato lo mide la otra mitad, `entity-manager-in-contract`.** Abarca lo que publica
  cualquier carpeta: `contracts/**` y `<carpeta>/{contracts,ports,events}/**`. Su línea base es de 26
  archivos, no 9. Con ella se ven también las 99 llamadas que pasan el gestor global a un contrato ajeno:
  no comparten transacción, pero dependen de que el contrato lo pida.

### 4. Reclavear exige una correspondencia instancia por instancia

Cuando cambia la medida y no el código, la línea base se reescribe con `--rekey-from`, y solo si se cumple
todo esto:

- **Mismo árbol.** Se comparan dos mediciones del mismo código, por su huella SHA-256, y la vieja es
  exactamente la línea base. Un reclaveado no puede esconder una regresión.
- **Una sola causa.** Cambia el modelo (contextos, DAG, superficie) o cambia el lector, nunca los dos en el
  mismo commit.
- **Cada instancia, explicada.** La identidad de una violación no depende del modelo: regla, archivo, línea y
  especificador. Entre las dos mediciones, cada una queda reclaveada, medida por primera vez o fuera de la
  medición. El motivo lo da la misma regla aplicada con el otro modelo (`same-group`, `allowed`,
  `building-block`…). Una diferencia sin motivo es un error, y no se escribe nada.
- **Publicada y citada.** La correspondencia se guarda en `tools/verify/module-boundaries.rekeys/`, la entrada
  del historial la cita con el ADR que la decide, y no se reescribe.

### 5. `forward-ref` también se mide por contexto

El ADR-0039 §1 no la nombra entre las reglas de grupo, pero su origen es un grupo. Pasa a ser el contexto.
Con eso, `PRODUCT_MODULE_OF_FOLDER` ya no interviene en ninguna regla de frontera.

### 6. Orden

Cada paso es un commit propio:

1. La herramienta de correspondencia y el modelo con superficie por carpeta. Mide lo mismo que hoy: 1.245.
2. Los contextos, el DAG y la superficie de §1 (el paso 3 del ADR-0039 §6), con su correspondencia.
3. El lector de §2 y §3, con la suya.

## Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| Mantener la exención en bloque | Quita 90 entradas sin corregir nada y esconde otras 145. |
| Exigir contratos a toda la plataforma | `common/pipes/uuid-param.pipe` o `i18n/localized.exception` no tienen interior que proteger. Sería una capa de paso por cada utilidad. |
| Mejorar las expresiones regulares | Cada caso nuevo pide otro patrón, y un patrón que falla no avisa: mide de menos. |
| Un programa con comprobación de tipos | Tarda 17 s y necesita que todo el árbol resuelva: un import roto se vuelve `any` y mide de menos sin avisar. Tampoco distingue la transacción del gestor global, porque los dos son `EntityManager`. Se usó como contraste (§«Cómo se verifica»). |
| Reclavear con `--force` | Guarda qué claves suben, no por qué, ni si alguna sube por el código. |
| Una correspondencia solo por claves | 63 claves nuevas no tienen origen, y una suma no dice qué import es cada uno. |

## Consecuencias

- **La línea base sube sin que el código empeore:** de 1.245 a 1.748 con los contextos, y a 1.881 con el
  lector. Es deuda que ya existía y no se veía.
- **Cada frente de la plataforma empieza con su número:** `audit`, `storage`, `mail`, `currencies` y el
  dominio que queda en `shared`.
- **El verificador necesita las dependencias instaladas** (`typescript`). En CI ya corre después de `npm ci`.
- **Límite conocido.** Solo se ve lo que el archivo dice. Un receptor que devuelve una fábrica
  (`factory.forCountry(x).assign(manager)`) o que se hereda de otra clase no se cuenta. Hoy ninguno cruza de
  contexto, y desaparecen con el parámetro `manager` (ADR-0033).

## Estado en el código

- **Paso 1, hecho** (`06c170b8`). `tools/verify/boundaries/rekey.mjs` y la orden `--rekey-from`, y el modelo con
  piezas de construcción, excepciones y superficie de pruebas. La medición no cambia.
- **Paso 2, hecho** (`a925546e`). Los contextos, el DAG y la superficie de §1, en `module-boundaries.config.mjs`:
  - la línea base pasa de 1.245 a 1.748: 1.082 reclaveadas, 666 medidas por primera vez y 163 que el grafo ya
    permite o que cambian de grupo, todas con su motivo;
  - la configuración se comprueba al cargarla. Además de lo que pide el ADR-0039, una pieza de construcción,
    una excepción o una frontera de carpeta que nombra algo que no existe es un error: una excepción que se
    queda atrás no mide nada, y parece que sí.
- **Paso 3, hecho.** El lector es el compilador (`syntax.mjs`, `transactions.mjs` y `extract.mjs`):
  - la línea base pasa de 1.748 a 1.881: 22 entidades ajenas y 119 transacciones que no se veían (112 a
    funciones y 7 a servicios), y 8 entradas que no eran ninguna y dejan de contarse;
  - ninguna otra regla cambia, y ninguna clave cambia de nombre.
- **Pendiente:** `entity-manager-in-contract` con el alcance de §3, que llega con `verify:unit-of-work`
  (ADR-0033 §1.4).

## Cómo se verifica

- **Pruebas del verificador** con árboles de ejemplo, que `npm run verify:boundaries` ejecuta antes de medir:
  - cada superficie, para producción y para pruebas;
  - los casos que el lector anterior leía mal;
  - cada forma de entregar una transacción, y las que no lo son;
  - la correspondencia: que cuadra clave por clave, que exige una sola causa y el mismo árbol, y que una
    diferencia sin motivo no se escribe.
- **Contraste con tipos,** hecho una vez con el lector de §3: las 282 transacciones que cuenta coinciden, línea
  por línea, con las que encuentra un programa con comprobación de tipos. Las otras 99 llamadas que ven los
  tipos pasan el gestor global.
- **Las correspondencias publicadas** en `tools/verify/module-boundaries.rekeys/`.
