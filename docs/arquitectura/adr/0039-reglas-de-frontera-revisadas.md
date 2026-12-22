# ADR-0039 · Contextos y reglas de frontera revisados

**Estado:** Aceptada · 2026-12-18 · la superficie pública (§2) y la última viñeta de §5, sobre reclavear, en [ADR-0044](0044-medicion-del-verificador-de-fronteras.md); `folder-cycle`, `foreign-table-sql`, `oversized-file` y `platform-layer` (§3), en [ADR-0045](0045-ciclos-sql-ajeno-capas-y-tamano.md)
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0003](0003-monolito-modular.md), [ADR-0008](0008-ddd-hexagonal-y-propiedad-de-datos.md), [ADR-0011](0011-infraestructura-celdas.md), [ADR-0015](0015-calidad-y-criterios-de-salida.md), [ADR-0025](0025-marco-de-producto-vertical.md), [ADR-0031](0031-division-del-dominio-de-monetizacion.md), [ADR-0033](0033-outbox-inbox-y-unidad-de-trabajo.md); [guía 16 §4.0, §4.15 y §5.9](../16-guia-de-modularizacion-y-buenas-practicas.md#415-reglas-de-frontera-revisadas) y [anexo 16-A](../16-anexo-inventario-completo.md)

Este ADR cierra la fase 0 de la guía 16 §4.15: qué mide el verificador de fronteras y contra qué destino.

## Contexto

Medido el 2026-12-18 en `tools/verify/`.

1. **Un mapa con dos trabajos.** `MODULE_OF_FOLDER` asigna cada carpeta a un módulo. Ese valor es a la vez:
   - el módulo de producto que declara cada controlador con `@InModule` (ADR-0025, `verify:product-scope`,
     `product-catalog.spec.ts`);
   - el grupo de frontera del DAG (`ALLOWED_DEPENDENCIES`).

   Reagrupar para medir mejor cambiaría qué producto entra dónde.
2. **Los grupos mezclan contextos:**
   - `identidad` incluye `saas`, `payment`, `geo`, `legal` y `control-plane`;
   - `configuracion` incluye `projects`, `documents`, `notifications`, `extensions`, `audit` y
     `workflow-engine`;
   - `ventas` incluye `einvoicing` y `compliance`.

   Dentro de un grupo, cualquier dependencia está permitida y no se cuenta.
3. **Entradas sin carpeta.** `jurisdictions` y `batch-processes` no existen. El comentario de cabecera
   sitúa la revaluación cambiaria en `batch-processes`, pero vive en
   `accounting/services/currency-revaluation.service.ts`.
4. **El destino «contabiliza por evento» es incorrecto** (guía 16 §4.2): un documento y su asiento se
   confirman juntos. El DAG de §2 corrige la dirección. El puerto de contabilización que la hace posible lo
   decide el ADR 0032, por escribir.
5. **Solo se miden los 5 ciclos entre grupos.** Entre carpetas hay 42 (guía 16 §4.15).
6. **El acoplamiento por SQL directo a tablas ajenas no se mide.** Por ejemplo, `saas/usage-sources.ts` lee
   siete tablas de otros dueños (ADR-0031).
7. **No hay límite de tamaño de archivo.** La guía 16 §4.14 lista los archivos de más de 600 líneas.
8. **`@nx/enforce-module-boundaries` está instalado como no-op** (`'*' -> ['*']`), y los módulos viven
   dentro de una sola aplicación Nx.
9. **El verificador ya tiene ocho familias:** las seis originales, más `folder-private-import` y
   `folder-forbidden-dependency`, que añadió el commit `8b01e64f` para `saas`, `control-plane` y
   `payment`. Su primera medición subió la línea base de 1.095 a 1.245 entradas con `--force`:
   - son 150 entradas nuevas de dos reglas que antes no existían;
   - ninguna clave anterior subió;
   - el verificador no guarda el motivo de un `--force`.

## Decisión

### 1. Dos mapas, dos preguntas

- **`MODULE_OF_FOLDER` pasa a llamarse `PRODUCT_MODULE_OF_FOLDER`.** Responde solo a «¿a qué módulo de
  producto pertenece esta carpeta?» (ADR-0025). Sus valores no cambian. El renombre es un commit
  mecánico propio, con sus tres consumidores y los documentos que lo nombran.
- **`CONTEXT_OF_FOLDER`, nuevo, responde a «¿a qué contexto pertenece esta carpeta?».** Es la columna
  «Contexto destino» de la guía 16 §4.0, para cada carpeta tal como existe hoy:
  - una carpeta que se va a dividir va al contexto de su parte principal hasta que su frente la divida.
    `localization` va a `fiscal` y `audit` a `plataforma`;
  - una carpeta que desaparece va al contexto de quien la absorbe. `workflows` va a `colaboracion` y
    `core` a `plataforma`;
  - `entitlements` y `usage` van a `monetizacion` desde que existan (ADR-0031).
- **Las reglas de grupo (`forbidden-dependency`, `module-cycle`, `private-import`,
  `foreign-entity-registration`, `cross-module-transaction`) pasan a medirse entre contextos.**
- **Los dos mapas son obligatorios y exactos.** El verificador falla si una carpeta falta en alguno, o si
  una entrada nombra una carpeta que no existe. Las entradas `jurisdictions` y `batch-processes` se
  borran y se corrige el comentario de la revaluación.

### 2. Contextos y DAG de destino

Cada contexto depende solo de los que lista, y solo de su superficie pública (`contracts/`, `ports/`,
`events/` o el `*.module.ts`). Todos dependen de `plataforma`. «Base» significa `plataforma`, `identidad`,
`monetizacion` y `colaboracion`.

| Contexto | Carpetas de hoy | Puede depender de |
| --- | --- | --- |
| `plataforma` | `common`, `shared`, `contracts`, `core`, `security`, `i18n`, `config`, `currencies`, `markets`, `geo`, `cache`, `queues`, `websockets`, `mail`, `search`, `health`, `metrics`, `storage`, `database`, `audit` | — |
| `control-plane` | `control-plane`, `payment`, `legal` | `plataforma` |
| `monetizacion` | `saas` (hasta disolverse), `entitlements`, `usage` | `plataforma`, `control-plane` |
| `identidad` | `auth`, `users`, `roles`, `organizations` | `plataforma`, `monetizacion` |
| `colaboracion` | `workflow-engine`, `workflows`, `documents`, `notifications`, `push-notifications`, `my-work` | `plataforma`, `identidad`, `monetizacion` |
| `extensiones` | `extensions` | base |
| `ledger` | `accounting`, `journal-entries`, `chart-of-accounts`, `dimensions`, `financial-reporting` | base |
| `fiscal` | `einvoicing`, `compliance`, `taxes`, `localization` | base, `ledger` |
| `presupuestos` | `budgets` | base, `ledger` |
| `consolidacion` | `consolidation` | base, `ledger` |
| `intercompania` | `intercompany` | base, `ledger` |
| `tesoreria` | `treasury`, `reconciliation` | base, `ledger` |
| `inventario` | `inventory`, `supply-chain`, `units-of-measure` | base, `ledger` |
| `activos-fijos` | `fixed-assets` | base, `ledger`, `fiscal` |
| `produccion` | `manufacturing` | base, `ledger`, `inventario` |
| `ventas` | `invoices`, `sales`, `customers`, `collections`, `pos`, `price-lists`, `customer-service` | base, `ledger`, `fiscal`, `tesoreria`, `inventario` |
| `compras` | `procurement`, `suppliers`, `accounts-payable` | base, `ledger`, `fiscal`, `tesoreria`, `inventario`, `presupuestos` |
| `rrhh` | `hcm`, `payroll` | base, `ledger`, `fiscal`, `tesoreria` |
| `proyectos` | `projects` | base, `ledger`, `ventas`, `rrhh` |
| `inteligencia` | `ai` | base, `inventario` |
| `lectura` | `reports`, `analytical-reporting`, `bi`, `dashboard`, `overview`, `datasheets`, `relationship-map` | base |
| `integracion-de-datos` | `data-transfer`, `inbound-mail` | base, `ledger`, `tesoreria`, `inventario`, `ventas`, `compras`, `rrhh` |

Por qué el DAG tiene esta forma:

- **El control-plane depende solo de `plataforma`.** Es global y publica hechos; nunca consulta a la celda
  ([ADR-0011](0011-infraestructura-celdas.md), [ADR-0031](0031-division-del-dominio-de-monetizacion.md) §3).
  El alta comercial (`control-plane/onboarding`, guía 16 §4.4) aprovisiona la celda por eventos del
  outbox ([ADR-0033](0033-outbox-inbox-y-unidad-de-trabajo.md)), como una saga con pasos compensables,
  no por llamadas.
- **La monetización depende del control-plane** por `PlanCatalog` y `SubscriptionReader` en la etapa A.
  En la etapa B depende solo de sus eventos (ADR-0031 §3).
- **La identidad depende de la monetización.** Los asientos de usuario se consumen con
  `EntitlementsPort.consume`, y `auth` lee `snapshot` hasta M6 (ADR-0031 §3). Dentro del contexto, `auth`
  no importa `entitlements` ni `usage` salvo esos contratos, y nunca `payment` ni `control-plane`
  (guía 16 §4.4). Lo comprueba `FOLDER_BOUNDARIES`.
- **Ledger no depende de ningún operativo.** Los operativos contabilizan por su puerto síncrono, dentro de
  la unidad de trabajo (guía 16 §4.2). Fiscal aplica el plan de cuentas por país llamando a Ledger, no al
  revés (guía 16 §4.7).
- **Lectura no lee tablas de nadie en el destino.** Se alimenta de eventos (guía 16 §4.13). Lo que hoy
  lee queda medido como deuda.

El grafo no tiene ciclos. El verificador lo comprueba al cargar la configuración: un ciclo en el destino
es un error de configuración, no una violación.

### 3. Reglas nuevas

| Regla | Qué mide | Línea base |
| --- | --- | --- |
| `folder-cycle` | Un ciclo A ↔ B entre carpetas, aunque sean del mismo contexto | Propia; la primera medición es la de la guía (42) |
| `foreign-table-sql` | SQL en una cadena (`FROM`, `JOIN`, `INTO`, `UPDATE`, `DELETE FROM`) sobre una tabla de otra carpeta, o `getRepository('<tabla>')` ajeno | Propia, por par de carpetas. Se excluyen las migraciones y `database/` |
| `oversized-file` | Un archivo de producción del backend o del cliente web con más de 600 líneas (guía 16 §4.14) | Por archivo: uno de la línea base no puede crecer; uno nuevo no puede pasar de 600 |
| `platform-layer` | La regla de capas dentro de la plataforma (guía 16 §4.6, paso 9) | Propia |
| `entitlement-coverage` | Todo endpoint declara `@RequiresFeature`, `@RequiresQuota` o `@AvailableOnAllPlans` (ADR-0031) | Cero desde la fase 1 de monetización |

Detalles de cada regla:

- **`foreign-table-sql`.** El dueño de cada tabla sale del catálogo `@Entity('<tabla>')` y de la carpeta
  donde está la entidad: el verificador lo genera, no se escribe a mano. Una tabla sin entidad (vistas,
  tablas de plataforma) va a una lista corta con su dueño y su motivo.
- **`oversized-file`.** Un archivo se exime solo con una línea `// file-size-allow: <motivo>` en su
  cabecera, que el informe lista.
- **`platform-layer`:**

  | Carpeta | Puede depender de |
  | --- | --- |
  | `config`, `i18n` | Ninguna otra carpeta de la plataforma |
  | `common` | `config`, `i18n` |
  | `security` | Las anteriores |
  | `shared` | Todas las anteriores |
  | `currencies`, `markets` | `common`, `config`, `i18n` |

- **`entitlement-coverage`** vive en `tools/verify/entitlement-coverage.mjs`, como pide la guía 16 §4.5.

### 4. Fronteras por carpeta

`FOLDER_BOUNDARIES` es el mecanismo de transición hasta que cada contexto sea una librería Nx:

- **Cada frente añade sus carpetas al empezar.** El de monetización suma `entitlements` y `usage`, con
  `notImportedBy: ['control-plane', 'payment']`, y la regla de `auth` de §2.
- **El objetivo es que todas las carpetas sean `strict`.** Cada carpeta expone solo su superficie pública,
  como hará el `exports` de una librería.
- **Hacia Nx.** Cuando un contexto pase a `libs/backend/<contexto>`, se activa
  `@nx/enforce-module-boundaries` con etiquetas `scope:<contexto>` y `type:contracts|domain|infra`. Para
  ese contexto, las reglas de este verificador se reemplazan por las de Nx, sin solaparse.

### 5. Gobierno de la línea base

- Las líneas base solo bajan (guía 16 §5.9).
- **`--force` exige `--reason "<texto que cite un ADR>"`.** El verificador guarda en el propio archivo de
  la línea base un historial `{fecha, motivo, claves que subieron}`. Una subida sin motivo no se escribe.
- **Primera entrada del historial:** la subida del 2026-12-18 (`8b01e64f`), con el motivo «ADR-0039:
  primera medición de `folder-private-import` y `folder-forbidden-dependency`; ninguna clave anterior
  subió».
- **Cambiar de módulo a contexto vuelve a clavear la línea base.** Se hace en un commit propio que publica
  la correspondencia entre las claves viejas y las nuevas. Ninguna clave nueva puede superar la suma de las
  viejas de las que procede.

### 6. Orden de implementación

Cada paso es un commit propio:

1. Renombre a `PRODUCT_MODULE_OF_FOLDER`, entradas obligatorias y exactas, y borrado de las inexistentes.
2. Gobierno de la línea base (§5).
3. `CONTEXT_OF_FOLDER`, el DAG de §2, la comprobación de que no tiene ciclos y la línea base reclaveada.
4. `folder-cycle`, `foreign-table-sql`, `oversized-file` y `platform-layer`, cada una con su línea base.
5. Las carpetas de cada frente en `FOLDER_BOUNDARIES`, al empezar el frente.
6. `entitlement-coverage`, en la fase 1 de monetización.

La cabecera del verificador describe todas las familias que aplica, y su informe agrupa por contexto y por
carpeta.

## Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| Reagrupar los valores de `MODULE_OF_FOLDER` | Cambiaría los módulos de producto (`@InModule`) y lo que cada producto ejecuta. |
| Activar ya `@nx/enforce-module-boundaries` | Los módulos son carpetas de una sola aplicación Nx; la herramienta no los ve. |
| Medir solo los ciclos entre contextos | Los ciclos internos (`accounting ↔ journal-entries`, `auth ↔ users`) son justo los que impiden mover carpetas. |
| Detectar SQL ajeno con un analizador de SQL completo | Más frágil ante plantillas y concatenaciones. Un patrón de palabras clave sobre el catálogo generado basta para un trinquete, y las dudas se ven en el informe. |
| Un límite de tamaño solo como aviso | La guía pide aviso y después error. Con línea base por archivo es error desde el primer día sin romper nada existente. |

## Consecuencias

- **El verificador mide contra el destino real.** Las cifras por contexto sustituyen a las de grupo, y la
  correspondencia se publica en el mismo commit.
- **Cada frente empieza con su frontera ya medida,** y termina con su parte de la línea base en cero.
- **El contexto de una carpeta cambia con su ADR.** Si un frente decide un contexto distinto para una
  carpeta, actualiza `CONTEXT_OF_FOLDER` y este DAG en el mismo commit.

## Estado en el código

- **Hecho:**
  - `FOLDER_BOUNDARIES` para `saas`, `control-plane` y `payment`, con sus dos reglas y su primera
    medición (`8b01e64f`).
  - Pasos 1 y 2 de §6: `PRODUCT_MODULE_OF_FOLDER` exacto (`bd5db15e`) y el gobierno de la línea base, con
    su historial (`fa9db1d6`).
  - El verificador, separado en piezas (`tools/verify/boundaries/`) con pruebas sobre árboles de
    ejemplo, que `npm run verify:boundaries` ejecuta antes de medir. Mide lo mismo que antes: 1.245
    entradas, instancia por instancia.
  - Paso 3 de §6: `CONTEXT_OF_FOLDER`, el DAG de §2 con la comprobación de que no tiene ciclos, el informe
    por contexto y carpeta, y la línea base reclaveada de 1.245 a 1.748 entradas con su correspondencia
    ([ADR-0044](0044-medicion-del-verificador-de-fronteras.md) §4). Una prueba exige que la tabla de
    [03 §1](../03-dominios-y-contextos.md) sea la de la configuración.
  - Paso 4 de §6: `folder-cycle`, `platform-layer`, `foreign-table-sql` y `oversized-file`, como las define
    [ADR-0045](0045-ciclos-sql-ajeno-capas-y-tamano.md). La última es un verificador propio, `verify:file-size`.
- **Pendiente:** los pasos 5 y 6 de §6.

## Cómo se verifica

- **`npm run verify:boundaries`:**
  - falla con una carpeta sin entrada, una entrada sin carpeta o un ciclo en el DAG de destino;
  - falla si sube cualquier clave;
  - `--force` sin `--reason` no escribe.
- **Pruebas del propio verificador**, con un árbol de ejemplo para cada regla: ciclo de carpetas, SQL
  ajeno, archivo grande, capa de la plataforma y la correspondencia de claves al reclavear.
