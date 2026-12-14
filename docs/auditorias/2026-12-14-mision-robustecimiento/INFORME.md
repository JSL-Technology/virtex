# Informe final: misión de robustecimiento empresarial y preparación para producción

| | |
|---|---|
| Fecha | 2026-12-14 |
| Rama | `claude/eager-keller-hrzy9b` (PR #207, borrador) |
| Base de la misión | `d247472c`. El primer arreglo de H-02, `1a61a44f`, es anterior. |
| Alcance pedido | H-02, H-01, H-03, contingencia e integridad del POS, H-04, H-05, observabilidad, rendimiento, releases, seguridad |
| Fuera de alcance, por decisión del usuario | **H-05 (pagos con pasarelas locales)** y el simulador de la DGII |

## Etiquetas de estado

Se usan en todo el informe:

- **Implementado**: el código existe.
- **Probado localmente**: tests unitarios en este repositorio.
- **Probado en integración**: contra PostgreSQL real, o la API real en proceso.
- **Probado en TesteCF**: aceptado por el ambiente de pruebas de la DGII.
- **Verificado en producción**: nada de este informe lo está.
- **Pendiente de certificación**.
- **Pendiente de autorización**: requiere una decisión o un permiso que no se tomó aquí.

---

## 1. Auditoría inicial

La misión parte de dos documentos.

**Auditoría integral** (`docs/auditorias/2026-12-13-auditoria-integral-RD-d191d34d/INFORME.md`):

| ID | Severidad | Hallazgo |
|---|---|---|
| H-01 | ALTO (proceso) | `main` sin protección; se fusionó sin CI en verde |
| H-02 | MEDIO | Retransmisión a ciegas de e-CF cuando la consulta previa fallaba |
| H-03 | ALTO (madurez) | Cero transmisiones reales y cero versiones publicadas |
| H-04 | MEDIO | Faltan IR-1, IR-18, RST y percepción de ITBIS; formatos no pasados por la herramienta de la DGII |
| H-05 | MEDIO (comercial) | Sin cobro con pasarelas locales |

**Prueba contra TesteCF** (`docs/auditorias/2026-12-13-prueba-testecf/INFORME.md`):

| ID | Severidad | Hallazgo |
|---|---|---|
| T-01 | MEDIA (diseño) | Con el intercambio suspendido, los documentos no se sellan |
| T-02 | BAJA | Se registraba un ambiente distinto del usado realmente |
| T-03 | BAJA | No se reconocía «Tipo de certificado no admitido» como rechazo de credenciales |
| T-04 | INFORMATIVA | El host de consumo de la DGII responde 500 de forma intermitente |

## 2. Hallazgos nuevos

| ID | Severidad | Hallazgo | Cómo se encontró |
|---|---|---|---|
| **H-02a** | ALTA | `outcome_unknown_since` no se limpiaba al decidirse un documento. Efecto: falsas alertas de «resultado desconocido». | Pruebas nuevas de conciliación sobre PostgreSQL |
| **H-02b** | MEDIA | Un REJECTED no guardaba su trackId. Efecto: el archivo del rechazo quedaba sin la referencia de la DGII. | Ídem |
| **H-02c** | MEDIA | El valor devuelto tras sellar no incluía el sello. Efecto: el llamador trabajaba con un documento sin sellar. | Ídem |
| **P-01** | ALTA | Si una venta POS hacía commit y la API caía antes de marcar la clave de idempotencia como completada, cada reintento del TPV recibía 409 para siempre. La venta existía, pero la caja no podía saberlo. | Revisión del interceptor de idempotencia |
| **P-02** | **ALTA** | Dentro de la transacción que bloquea el turno, la venta POS consultaba la contingencia por **otra conexión del pool**. Con 20 ventas simultáneas (el tamaño del pool), todas esperaban el bloqueo y la que lo tenía esperaba una conexión libre. Resultado: 120 s de espera y error 500. Afectaba también a devoluciones POS y a la emisión de facturas. | **Prueba de carga** (`verify:load`) |
| **P-03** | **CRÍTICA** | Cada tarea en segundo plano (`runAsTenantJob`) reserva una conexión para toda su vida, pero `dataSource.query`, `dataSource.manager` y `dataSource.createQueryBuilder()` pedían **otra** al pool. Con 20 ventas POS electrónicas simultáneas, las 20 tareas de sellado ocupaban el pool entero y cada una esperaba una segunda conexión que nadie liberaba. Resultado: **la API dejaba de responder a todas las empresas, sin límite de tiempo** (no había ninguna sentencia en curso que el `statement_timeout` pudiera cortar). | **Prueba de carga** con e-CF reales (E32 firmado), al dejar de ser vacía la comprobación de números fiscales |
| **P-04** (corregido) | MEDIA | Mientras espera el sello (hasta 5 s), la venta POS retiene su propia conexión y la tarea de sellado necesita otra. Con tantas ventas electrónicas simultáneas como conexiones tiene el pool, cada venta agota la espera: unos 5,9 s de latencia y el ticket se imprime sin el código de seguridad (se reimprime después con él). | Prueba de carga con E32, concurrencia 20 frente a 8 |
| **EVID-01** | MEDIA | La prueba de carga anterior afirmaba «ningún número fiscal repetido», pero la empresa de prueba no tenía rango autorizado: **ninguna venta recibió número fiscal** y la comprobación no probaba nada. | Revisión de la propia prueba |
| **T-01 (corrección)** | — | Este informe daba T-01 por «no abordado». **Estaba resuelto** en `5a7f44c3`: el documento se sella antes de comprobar la suspensión. Lo cubre `fiscal-submission.spec.ts`, y la mutación que invierte el orden hace fallar la prueba. | Lectura del código y mutación |
| **REL-01** | MEDIA | El `down()` de la migración del registro de entregas borraba la evidencia de lo enviado a la DGII | Auditoría de reversión |
| **REL-02** | MEDIA | Sin etiquetas, sin changelog y sin procedimiento de reversión: el flujo de release nunca se ha ejecutado | Auditoría de releases |
| **H-04 (corrección)** | — | La auditoría anterior listaba la percepción del art. 354-1 como algo que el producto debía hacer. **No es así**: la cobra la DGA en aduana a importadores **no inscritos**. Al producto solo le corresponde acreditarla en la casilla 32 del IT-1. | Lectura de la Ley 30-26 archivada |

## 3. Causas raíz

| Hallazgo | Causa raíz |
|---|---|
| H-02 | El reintento no distinguía entre «no se entregó» y «no sé si se entregó». No había registro de entregas, así que el único dato disponible era el estado del documento, y un fallo de consulta se trataba como «no enviado». |
| H-02a–c | Ninguna prueba ejercía los caminos de salida de cada estado contra una base real. |
| P-01 | El interceptor de idempotencia guarda la clave en una tabla aparte de la venta. Las dos escrituras no son atómicas, y una clave `in_progress` no tenía forma de recuperarse. |
| P-02 | `FiscalContingencyService` decidió a propósito leer «fuera de la transacción del llamador». No es incorrecto en semántica, pero es incompatible con un llamador que mantiene un bloqueo y una conexión. Ninguna prueba ejercía concurrencia igual o mayor que el pool. |
| REL-01 | Los `down()` se escriben pensando en el esquema, no en los datos que el esquema guarda. |
| H-01, H-03, REL-02 | Dependen de acciones de administración y de un titular con certificado que no se han realizado. No es un defecto de código. |

## 4. Cambios arquitectónicos

1. **Máquina de estados fiscal con estado `UNKNOWN`**: un resultado desconocido es un estado propio, no un error ni un rechazo.
2. **Registro de entregas** (`fiscal_submission_attempts`), con entrega NOT_DELIVERED, DELIVERED o UNKNOWN.
   - Reenviar exige leer el registro y **conciliar con la DGII antes**: `consultatrackids`, o `consultarfce` para el E32 resumido.
   - Sin conciliación, solo una persona con verificación reforzada puede autorizar el reenvío.
3. **Historial de transiciones** (`fiscal_submission_transitions`): lo escribe un trigger, es solo de inserción, y existe aunque el código de aplicación cambie.
4. **Sellado inmutable**: un trigger calcula `payload_sha256` y rechaza la reescritura de un payload sellado.
5. **Fencing**: cada escritura de un trabajador comprueba que sigue siendo dueño del envío (`attempts`); si no, `LeaseLostError`.
6. **Idempotencia recuperable** (`@Idempotent({ resumable: true })`):
   - una clave `in_progress` abandonada se toma con un compare-and-set tras 120 s;
   - la venta guarda su propia clave (índice único parcial), así que la reanudación encuentra la venta en vez de duplicarla.
7. **Lecturas dentro de la transacción del llamador** en la consulta de contingencia (P-02).
8. **Reversión por imagen, no por esquema**, con `down()` que se niegan a destruir evidencia fiscal.

## 5. Cambios de código, por hallazgo

| ID | Severidad | Estado anterior | Solución aplicada | Evidencia | Pruebas | Commit | Riesgo residual |
|---|---|---|---|---|---|---|---|
| H-02 | MEDIO | Reenvío a ciegas si la consulta fallaba | Estado UNKNOWN, registro de entregas, conciliación previa, fencing, conciliación manual con verificación reforzada | `fiscal-submission-reconciliation.spec.ts` | 15 escenarios sobre PostgreSQL, 49+ casos del adaptador, 4 mutaciones detectadas | `1a61a44f`, `5f300208`, `5a7f44c3`, `793f26a5`, `434195a8` | Sin prueba contra la DGII real. La conciliación y el historial de envíos están en el detalle de factura y, para cualquier documento en revisión (ventas y devoluciones POS incluidas), en Configuración fiscal → tarjeta de la autoridad. |
| H-02a–c | ALTA/MEDIA | Ver §2 | Corregidos en el servicio | Ídem | Ídem | `5a7f44c3` | — |
| H-01 | ALTO | `main` sin protección | Ruleset versionado, verificador local y en vivo con 18 pruebas negativas, workflow diario que abre una issue, procedimiento de excepción | `docs/operacion/gobierno-de-main.md` | `verify-governance.test.mjs` | `28fbab25` | **`main` sigue sin protección** (verificado por la API de GitHub). Pendiente de autorización. |
| H-03 | ALTO | Sin protocolo ni transmisiones | Protocolo de 16 pasos ejecutable por el titular, con evidencia saneada y SHA-256 | `evidencias/protocolo-testecf/` | Ejecutado contra TesteCF real: pasos 1–3 PASS, paso 4 FAIL (esperado, certificado de prueba), 5–15 BLOQUEADOS | `1eaa2e61` | Pendiente de certificación |
| T-02 | BAJA | Ambiente registrado erróneo | El ambiente se deriva del que se usó | `dgii-config.service.spec.ts` | Sí | `5a7f44c3` | — |
| T-03 | BAJA | Texto no reconocido | Patrón ampliado; caso literal fijado en test | `dgii-error-message.spec.ts` | Sí | `5a7f44c3`, `a4814975` | — |
| T-01 | MEDIA (diseño) | Sin sello durante la suspensión | Se sella antes de comprobar la suspensión; solo se omite la transmisión | `fiscal-submission.spec.ts` («F-02 … sealed … never transmitted») | Mutación (comprobar la suspensión antes de sellar) → 1 prueba falla | `5a7f44c3` | Ninguno conocido |
| P-03 | CRÍTICA | API bloqueada sin límite con ventas electrónicas ≥ pool | Dentro de una tarea en segundo plano, `dataSource.query`, `dataSource.manager` y `dataSource.createQueryBuilder()` usan la conexión de la tarea (`tenant-repository.patch.ts`, `TenantStore.job`). Si la tarea ya terminó, se vuelve al pool. | `evidencias/carga/carga.json` (600 ventas E32, todas numeradas) | `tenant-job-pool.integration.spec.ts` con un pool de **una** conexión: 6 casos; sin la corrección fallan los 6 | este PR | `dataSource.createQueryRunner()` explícito dentro de una tarea sigue pidiendo otra conexión. Con instrumentación no apareció ninguno en la ruta de sellado. |
| P-04 | MEDIA | 5,9 s y ticket sin sello con ventas electrónicas ≥ pool | El sellado corre en la conexión de la propia venta (`RunOptions.sealOnly` + `sealThenTransmit`) y devuelve la reserva al terminar. La transmisión va después, en segundo plano, con una reserva nueva, y reutiliza el sello guardado. Solo en regímenes que pueden restaurar el sello (`restoreSealed`, hoy RD); en los demás nada cambia, para que lo enviado sea lo impreso. | Concurrencia 20: p50 de 5906 a 2147 ms; 300/300 tickets con código de seguridad, en un terminal y en cuatro | 2 integraciones (`fiscal-submission.spec.ts`, P-04) + 2 unitarias (`pos.service.spec.ts`); 2 mutaciones detectadas (cortar sin `restoreSealed`, no devolver la reserva) | este PR | La transmisión de una venta espera a que el sello esté guardado |
| P-01 | ALTA | 409 permanente tras una caída | Clave guardada en la venta + toma de la clave abandonada | `idempotency.interceptor.spec.ts`, `pos.service.spec.ts` | 3 + 2 casos nuevos; ráfaga de 25 peticiones con la misma clave → 1 venta | `93309a8e`; asientos contables en esta ronda | Extendido a `POST /journal-entries` (la clave se guarda en `journal_entries.idempotency_key`). `verify:load` §E envejece la clave de una venta y de un asiento y comprueba que el reintento devuelve el mismo documento y no crea otro. Las otras ~58 rutas `@Idempotent` siguen respondiendo 409 tras una caída: seguro (no duplica), pero exige intervención; cada una necesita su columna de clave y su migración. |
| P-02 | ALTA | Bloqueo de 120 s y 500 bajo concurrencia ≥ pool | Lectura con el `manager` del llamador en ventas POS, devoluciones y facturas | `evidencias/carga/antes-de-la-correccion.txt` (38 respuestas 500) y `evidencias/carga/carga.json` (300/300) | Integración nueva que falla si se lee fuera de la transacción; mutación detectada | `9dbd4ae3` + barrido | Tras un barrido con un escáner heurístico se corrigieron además clientes, cotizaciones, notas de débito, retenciones y plan de cuentas. La lectura de configuración en `issuableTypes` y en la revaluación cambiaria se dejó como estaba: usa un repositorio inyectado, que ya resuelve a la conexión de la transacción, y pasar el `manager` a otro módulo lo prohíbe `verify:boundaries`. Ver §17. |
| REL-01 | MEDIA | `down()` destruía evidencia | `down()` se niega si hay registros | `1790131500000-…ts` | No ejecutado: revertir la BD de desarrollo habría revertido otras migraciones | `983e68f5` | — |
| REL-02 | MEDIA | Sin changelog ni reversión | `CHANGELOG.md`, `docs/operacion/releases-y-reversion.md` | — | — | `983e68f5` | Sin etiquetas: el flujo de release nunca se ha probado |
| H-04 | MEDIO | Matriz inexistente; IR-1 sin implementar | `MATRIZ-CUMPLIMIENTO-RD.md`. Borrador del IR-1 para los ejercicios 2017–2026, con la aritmética de la plantilla oficial, y fuentes archivadas con su vigencia. | 154 pruebas de formato existentes, más 11 del IR-1 (2 mutaciones detectadas) | Sí | `120ad738`, `644d6208`, `2f4facd4` | IR-18 y RST como emisor siguen sin implementar. El IR-1 de 2027 queda pendiente de la plantilla de la DGII. Nada se ha pasado por la pre-validación de la DGII. |
| H-05 | MEDIO | Sin pasarelas | **Omitido por el usuario** | — | — | — | Sin cambios |

## 6. Archivos modificados

69 archivos desde `d247472c` (+4544 / −159), más este informe. Por área:

- **Facturación electrónica:**
  - `einvoicing/entities/*` (intento, transición, envío);
  - `regimes/do/dgii-delivery.ts`, `dgii.adapter.ts`, `dgii-transport.service.ts`, `dgii-error-message.ts`, `dgii-config.service.ts`;
  - `services/fiscal-submission.service.ts`, `fiscal-submission.reconciler.ts`, `fiscal-metrics.ts`, `fiscal-contingency.service.ts`;
  - `fiscal-regime-settings.controller.ts`, `dto/reconcile-submission.dto.ts`.
- **POS:** `pos.service.ts`, `pos.controller.ts`, `pos-returns.service.ts`, `entities/pos-sale.entity.ts`.
- **Facturas:** `invoices.service.ts`.
- **Idempotencia:** `shared/idempotency/*`.
- **Cliente web:** `core/services/einvoicing.ts`, `step-up.service.ts`, `features/invoices/detail/*`, catálogos i18n.
- **CI y gobernanza:** `.github/rulesets/main.json`, `.github/workflows/ci.yml`, `.github/workflows/governance.yml`, `tools/ci/*`.
- **Herramientas:** `tools/dgii/protocolo-certificacion.ts`, `tools/verify/load-pos-ledger.ts`, `tools/verify/invoicing-lifecycle.ts`.
- **Observabilidad:** `deploy/monitoring/fiscal-alerts.yml`.
- **Documentación:**
  - `docs/operacion/` (conciliación UNKNOWN, gobierno de `main`, protocolo de certificación, releases y reversión);
  - `CHANGELOG.md`;
  - esta carpeta.

## 7. Migraciones

| Migración | Qué hace | ¿Reversible? | ¿Funciona la imagen anterior encima? |
|---|---|---|---|
| `1790131400000-FiscalSubmissionUnknownStatus` | Añade el valor `UNKNOWN` al enum | No: PostgreSQL no elimina valores de un enum, y hacerlo falsearía hechos | Sí |
| `1790131500000-FiscalSubmissionDeliveryLedger` | Tablas de intentos y transiciones, triggers de sellado e historial, columnas de autorización, FKs `ON DELETE CASCADE` | Solo si no hay registros | Sí. El trigger de sellado rechaza un payload reescrito, que es lo deseado. |
| `1790131600000-PosSaleIdempotencyKey` | `pos_sales.idempotency_key` + índice único parcial por empresa | Sí | Sí |

`check:schema-drift` y `verify:migration-identities` pasan.

## 8. Nuevas pruebas

| Prueba | Tipo | Qué detecta |
|---|---|---|
| `fiscal-submission-reconciliation.spec.ts` (15 escenarios) | Integración (PostgreSQL) | Respuesta perdida, excepción → UNKNOWN, revisión tras 24 h, rechazo concluyente, credenciales rechazadas, fallo de BD tras la respuesta, dos trabajadores con fencing, unicidad de intentos, caída larga, reinicio, autorización y registro manual, inmutabilidad del payload, transiciones solo de inserción |
| `dgii.adapter.spec.ts` (49+ casos) | Unitaria | Clasificación de entrega, duplicados, fallos de consulta, CerteCF, autorización, `priorDelivery`, `isAuthorityHandle` |
| `idempotency.interceptor.spec.ts` (+3), `pos.service.spec.ts` (+2) | Unitaria | Toma de una clave abandonada solo en rutas reanudables; la venta con clave se devuelve en lugar de duplicarse |
| `fiscal-contingency.integration.spec.ts` (+1) | Integración | Toda lectura de contingencia pasa por la transacción del llamador (P-02) |
| `dgii-error-message.spec.ts` (+1) | Unitaria | Texto literal de TesteCF (T-03) |
| `verify-governance.test.mjs` (18) | Unitaria | Cada debilitamiento del ruleset y del CI requerido |
| `tools/verify/load-pos-ledger.ts` (`npm run verify:load`) | Carga e integración (API en proceso + PostgreSQL) | Ventas duplicadas o perdidas, stock inexacto, números fiscales repetidos, asientos descuadrados, numeración repetida, idempotencia bajo ráfaga |

**Pruebas de las pruebas (mutaciones).** Se introdujo cada defecto, se ejecutó la suite y se restauró el código:

| Defecto introducido | Tests que fallan |
|---|---|
| `priorDelivery` siempre NONE | 5 |
| Sin fencing | 1 |
| Todo fallo clasificado como NOT_DELIVERED | 3 |
| UNKNOWN registrado como REJECTED | 7 |
| Contingencia leída fuera de la transacción (P-02) | 1 |

## 9. Resultados de pruebas

| Suite o verificador | Resultado |
|---|---|
| Jest de facturación electrónica | 610/610 |
| Jest de POS y shared | 294/294 |
| Jest de contingencia, POS y facturas tras P-02 | 323/323 |
| Jest de `markets/do` (formatos y declaraciones) | 165/165, con el IR-1 |
| Jest de `compliance` y `markets` | 894/894 |
| Cliente web (detalle de factura, verificación reforzada) | 19/19 |
| `tsc` de la API | Sin errores |
| `verify:*` en verde | `ecf`, `invoicing`, `boundaries`, `rls`, `tenancy`, `tenant-scope`, `i18n`, `localized-errors`, `message-params`, `step-up-coverage`, `body-dto`, `auth-contract`, `migration-identities`, `date-columns`, `typescript-prose`, `required-markers`, `country-neutrality`, `upgrade-path`, `tenancy-migration`, `rls-runtime` (como `virtex_app`), `ledger` (28), `money-rounding`, `numeric-transformers`, `purchasing` (42), `journal-api` (9), `governance`, `load` |
| `verify:desktop-policy` | **4 fallos**, también en la base de la misión (comprobado en un worktree): preexistentes y ajenos |
| ESLint | Solo advertencias |

## 10. Evidencias de DGII

- `evidencias/protocolo-testecf/`: ejecución real contra TesteCF con el certificado de prueba autofirmado.
  - Contiene `protocolo.json`, `http-dgii.json`, los XML y `SHA256SUMS.txt`.
  - Se revisó con grep que no contiene contraseña, clave privada ni token.
- Resultado:
  - semilla obtenida y firmada, válida contra el XSD;
  - `validarsemilla` responde HTTP 400 «Tipo de certificado no admitido»;
  - el producto lo interpreta como rechazo de credenciales y suspende el intercambio.
- **No hay ningún comprobante aceptado por la DGII.**

## 11. Estado de certificación

**Pendiente de certificación.** Para avanzar hace falta un certificado de persona jurídica emitido por una entidad acreditada por INDOTEL y la autorización del titular del RNC en la Oficina Virtual. El titular ejecuta `tools/dgii/protocolo-certificacion.ts` siguiendo `docs/operacion/protocolo-certificacion-ecf.md`. Ningún test local sustituye esa certificación.

## 12. Estado de CI

- `434195a8`: todo verde.
- `793f26a5`, `28fbab25` y `1eaa2e61`: «CI required» figura en fallo porque cada ejecución fue **cancelada** por el push siguiente, no por una prueba fallida.
- Los commits posteriores se verifican en el PR. El estado de la última ejecución se indica en la descripción del PR #207 al actualizarla.
- El workflow `governance.yml` corre en `main`. Cuando se fusione, abrirá una issue mientras `main` siga sin protección.

## 13. Estado de seguridad

- **Dependencias de producción** (`npm audit --omit=dev`): 0 críticas, 0 altas, 49 moderadas. No se analizaron una por una.
- **Superficie nueva:** las rutas de conciliación manual exigen el permiso y la verificación reforzada `RECONCILE_FISCAL_DOCUMENT` (cubiertas por `verify:step-up-coverage`). El Track ID se valida con el hook del adaptador.
- **Secretos:**
  - ningún certificado, contraseña ni token en Git;
  - el protocolo de certificación lee la contraseña de un archivo o de un prompt oculto, y sanea toda la evidencia;
  - la prueba de carga omite cookies y tokens en su evidencia.
- **Integridad:**
  - el payload sellado y el historial de transiciones son inmutables en la BD;
  - RLS verificado en ejecución como `virtex_app`.
- **No realizado:** pruebas de intrusión y análisis de las 49 vulnerabilidades moderadas.

## 14. Estado de pagos

**Omitido por decisión del usuario.** H-05 sigue igual que en la auditoría: el POS registra pagos con tarjeta pero no los procesa, y no hay pasarelas locales.

## 15. Estado normativo

Ver `MATRIZ-CUMPLIMIENTO-RD.md`. En resumen:

- **Formatos 606/607/608/609/623:** implementados y probados localmente (154 pruebas de formato), pero **ninguno pasado por la pre-validación de la DGII**.
- **IT-1, IR-17, IR-3, IR-2 y anticipos:** borradores casilla a casilla, que se digitan en la Oficina Virtual.
- **IR-1:** borrador para los ejercicios 2017–2026, con la plantilla IR-1 Versión 2018 archivada (DEC-09). Para 2027 se niega hasta que la DGII publique la plantilla con la escala de la Ley 30-26. El tope de gastos educativos sigue al instructivo, porque la plantilla oficial lee una celda vacía.
- **No implementado:**
  - IR-18 (sin fuente oficial archivada, así que no se describe);
  - RST para quien está acogido (falta el reglamento).
- **Percepción del art. 354-1:** no aplica a un contribuyente inscrito. Solo queda la casilla 32 del IT-1, que se digita a mano.

## 16. Pruebas de rendimiento

`npm run verify:load`, con 300 peticiones por escenario y concurrencia 20.

**Segunda ronda (con comprobantes electrónicos reales).** La primera ronda no asignaba números fiscales (EVID-01). Ahora la sonda registra un rango E32, un certificado autofirmado generado en el momento y el tipo de ingreso. Los endpoints de la DGII apuntan a un puerto local cerrado, así que no sale nada de la máquina y las ventas quedan en contingencia. Así encontró P-03 y P-04.

| Escenario (E32 firmado) | Rendimiento | p50 | p95 | p99 | Resultado |
|---|---|---|---|---|---|
| `POST /pos/sales`, un terminal, concurrencia 20, **antes de P-03** | — | — | — | — | 20/20 aceptadas y después **API bloqueada**: 20 conexiones retenidas e inactivas tras `set_config` |
| `POST /pos/sales`, un terminal, concurrencia 20, antes de P-04 | 3,5 ventas/s | 5906 ms | 6181 ms | 6254 ms | 300/300, todas numeradas; espera de 5 s agotada |
| `POST /pos/sales`, 4 terminales, concurrencia 20, antes de P-04 | 3,4 ventas/s | 5897 ms | 6168 ms | 6308 ms | 300/300; cada caja cuadra (75 ventas, 8.850,00) |
| `POST /pos/sales`, un terminal, concurrencia 20, **después de P-04** | 9,1 ventas/s | 2147 ms | 2906 ms | 3642 ms | 300/300; **300/300 tickets con código de seguridad** |
| `POST /pos/sales`, 4 terminales, concurrencia 20, **después de P-04** | 9,9 ventas/s | 1945 ms | 3475 ms | 4678 ms | 300/300; 300/300 con código; cada caja cuadra |
| `POST /pos/sales`, un terminal, concurrencia 8 (80 peticiones) | 9,2 ventas/s | 881 ms | 1159 ms | 1284 ms | 80/80, selladas dentro de la espera |
| `POST /pos/sales`, 4 terminales, concurrencia 8 (80 peticiones) | 10,7 ventas/s | 709 ms | 1107 ms | 1259 ms | 80/80 |
| 5 aperturas simultáneas del mismo terminal | — | — | — | — | 1 turno abierto (201) y 4 rechazadas (409) |
| `POST /journal-entries` | 28,5 asientos/s | 516 ms | 1665 ms | 2130 ms | 300/300 |

Primera ronda (sin números fiscales):

**Entorno:**
- máquina de 4 CPU y 15 GB;
- PostgreSQL 16 local;
- pool de 20 conexiones;
- Node 22;
- transporte `fastify.inject` en proceso, sin red ni TLS;
- una sola réplica.

| Escenario | Rendimiento | p50 | p95 | p99 | Resultado |
|---|---|---|---|---|---|
| `POST /pos/sales`, un terminal, antes de P-02 | — | — | — | — | **38 respuestas 500** tras 120 s de espera cada una; ejecución detenida |
| `POST /pos/sales`, un terminal, después de P-02 | 12,1 ventas/s | 1557 ms | 2641 ms | 4260 ms | 300/300 aceptadas |
| 25 peticiones simultáneas con la misma clave | — | 39 ms | 47 ms | 90 ms | 1 venta (201) y 24 «en curso» (409) |
| `POST /journal-entries` | 27 asientos/s | 591 ms | 1627 ms | 2153 ms | 300/300 |

Comprobado en la BD después de la carga:
- 300 ventas, cada una exactamente una vez;
- el stock bajó exactamente 300;
- ningún número fiscal repetido;
- todos los asientos cuadran;
- ninguna numeración repetida.

**Cómo leer estas cifras.**
- Las ventas de un mismo terminal se serializan **a propósito**: bloquean el turno para que sus totales no se pisen. Con 20 en cola, cada una espera a las demás, así que la latencia p50 es la cola, no el coste de una venta (≈ 80 ms en serie).
- 12 ventas por segundo y terminal está muy por encima del ritmo de un cajero.
- **No medido:**
  - varias réplicas de la API;
  - red y TLS;
  - una base de datos con volumen de producción;
  - la transmisión a la DGII bajo carga.
- Son cifras de referencia para comparar versiones, no de capacidad.

## 17. Riesgos residuales

| Riesgo | Severidad | Mitigación actual |
|---|---|---|
| Ningún e-CF aceptado por la DGII | ALTA | Protocolo listo; depende del titular |
| `main` sin protección | ALTA | Verificador diario, CI requerido en el ruleset versionado. **Pendiente de autorización.** |
| El patrón de P-02 (segunda conexión dentro de una transacción con bloqueo) en otros servicios | BAJA | Barrido heurístico hecho y corregido en las rutas interactivas. La lectura de configuración en `issuableTypes` y en la revaluación **no** abre una segunda conexión: usa un repositorio inyectado, y el parche de inquilino (`Repository.manager`) lo resuelve a la conexión de la petición o de la tarea, que es la de la transacción. El patrón de P-02 es exclusivo de `dataSource.manager`, `dataSource.query` y `dataSource.createQueryBuilder()` fuera de una tarea (dentro de una tarea, P-03 ya los enruta). Quedan: el ANECF de `dgii-document-events` (deliberado y documentado), procesos por lotes (cierre, ajuste por inflación, traspaso de resultados, ajustes de auditoría, plantillas de localización), la subida al almacenamiento de ajustes de auditoría, el alcance intercompañía y el registro de auditoría de `account-jobs`. El escáner es heurístico y no sustituye una prueba de carga por ruta. |
| ~59 rutas `@Idempotent` no reanudables responden 409 tras una caída | BAJA | Seguro (sin duplicados); requiere esperar o intervenir |
| Con una ráfaga mayor, la venta más lenta llegó a 6,7 s (4 terminales, máximo). Pasar de 5 s significa ticket sin sello, que se reimprime | BAJA | `DB_POOL_SIZE` según la concurrencia esperada por réplica |
| `dataSource.createQueryRunner()` explícito dentro de una tarea en segundo plano | BAJA | No apareció en la ruta de sellado instrumentada; no hay verificador que lo impida |
| Un documento UNKNOWN que todavía no está en revisión (menos de un día y conciliación automática en curso) no aparece en la tarjeta de la autoridad | BAJA | Pasa a revisión solo; mientras tanto se concilia de forma automática |
| Las reglas de alerta no se han validado con `promtool` ni con un Prometheus real | BAJA | El YAML carga y contiene las 12 reglas |

## 18. Deuda técnica

- Barrido de servicios que lean con `dataSource.manager` desde dentro de transacciones del llamador.
- Hacer reanudables las rutas `@Idempotent` cuyo efecto pueda guardar su propia clave, como se hizo con las ventas.
- Escenarios de carga con varias réplicas y en CI con umbrales (varios terminales: hecho).
- RST como emisor; confirmar IR-18 con fuente oficial; IR-1 de 2027 cuando la DGII publique su plantilla; Anexos RD y RG del IR-1.
- 4 fallos preexistentes de `verify:desktop-policy`.
- 49 vulnerabilidades moderadas de dependencias.

## 19. Commits

| Commit | Descripción |
|---|---|
| `1a61a44f` | fix(einvoicing): un reintento no retransmite a ciegas si no se pudo consultar a la DGII (H-02) |
| `5f300208` | feat(einvoicing): registro de intentos, historial de transiciones y estado UNKNOWN (H-02) |
| `5a7f44c3` | fix(einvoicing): conciliación antes de reenviar, fencing y conciliación manual (H-02) |
| `793f26a5` | feat(client-web): estado UNKNOWN y conciliación manual en el detalle de factura (H-02) |
| `434195a8` | feat(observabilidad): alertas y runbook de comprobantes con resultado desconocido (H-02) |
| `28fbab25` | ci(gobernanza): verificador de las reglas de main y procedimiento de excepción (H-01) |
| `1eaa2e61` | feat(dgii): protocolo de certificación e-CF ejecutable por el titular (H-03) |
| `93309a8e` | fix(pos): una venta cuya respuesta se perdió no queda bloqueada ni se duplica (P-01) |
| `120ad738` | docs(fiscal): matriz de cumplimiento regulatorio RD (H-04) |
| `9dbd4ae3` | fix(pos): la consulta de contingencia usa la transacción del llamador (P-02) |
| `983e68f5` | docs(releases): política SemVer, changelog y reversión por imagen |
| `ec856a40` | test(carga): prueba de carga y concurrencia de ventas POS y asientos |
| `a4814975` | test(dgii): fija el texto literal de TesteCF como rechazo de credenciales (T-03) |
| `57fcf0c3` | docs(auditoria): informe final de la misión de robustecimiento |
| `644d6208` | docs(fiscal): archiva IR-1 2018 e IR-2 2018 con su vigencia |
| `2f4facd4` | feat(fiscal): borrador del IR-1 de personas físicas, ejercicios 2017-2026 (H-04) |

## 20. Estado del PR

PR #207, **borrador**, rama `claude/eager-keller-hrzy9b`. No se ha fusionado ni aprobado, ni se hará desde aquí.

## 21. Acciones pendientes de autorización

| Acción | Quién | Cómo |
|---|---|---|
| Aplicar la protección de `main` | Administrador del repositorio | `tools/ci/apply-branch-ruleset.sh`. El token de esta sesión tiene permiso de administración, pero **no se aplicó sin la autorización explícita del usuario**. Está pedida y sin respuesta. |
| Revisores obligatorios en el entorno `production-release` y protección de etiquetas `v*` | Administrador | `docs/operacion/releases-y-reversion.md` |
| Certificación e-CF | Titular del RNC con certificado acreditado | `docs/operacion/protocolo-certificacion-ecf.md` |
| Pre-validación de 606/607 en la herramienta de la DGII | Contador, con Excel en Windows | `MATRIZ-CUMPLIMIENTO-RD.md` §8 |
| Confirmar en dgii.gov.do que el IR-1 Versión 2018 sigue siendo la plantilla vigente (este entorno recibe 403) y revisar el borrador IR-1 | Contador o equipo fiscal | `MATRIZ-CUMPLIMIENTO-RD.md` §9 |
| Publicar la primera versión (`v0.1.0` o la que se decida) | Mantenedor | `docs/operacion/releases-y-reversion.md` |
| Revisión contable de I-05, I-06 y D-04 | Contador local | Matriz §2 y §4 |
| Fusión del PR #207 | Revisor humano | Tras CI en verde |

## Calificaciones (0–10)

No se otorga un 10 a ninguna dimensión: a todas les falta evidencia de TesteCF o de producción.

| Dimensión | Nota | Por qué no es más alta |
|---|---|---|
| Integración fiscal: trazabilidad, idempotencia, recuperación | **8** | Probada en integración con mutaciones; sin aceptación de la DGII |
| Certificación DGII | **3** | Protocolo ejecutable y probado hasta la autenticación; ningún comprobante aceptado |
| Integridad del POS (idempotencia, contingencia, concurrencia) | **8** | P-01, P-02 y P-03 y P-04 corregidos y probados bajo carga con e-CF y 4 terminales; T-01 resuelto |
| Integridad contable | **8** | Invariantes en la BD, asientos cuadrados bajo carga; sin carga de volumen real |
| Rendimiento y concurrencia | **6** | En proceso, una réplica, sin red; encontró tres defectos reales (P-02, P-03, P-04), todos corregidos |
| Gobernanza del CI | **5** | Reglas versionadas y verificadas, pero `main` sigue sin protección |
| Releases y reversión | **4** | Pipeline firmado y procedimiento escrito; nunca ejecutado, sin etiquetas |
| Observabilidad | **7** | Métricas, alertas y runbook; reglas no validadas en Prometheus |
| Cumplimiento normativo RD | **6** | Formatos y borradores probados localmente, ahora con el IR-1; IR-18 y RST pendientes; nada validado por la DGII |
| Seguridad | **7** | Verificación reforzada, RLS en ejecución, 0 vulnerabilidades altas; sin pentest |
| Pagos | **sin nota** | Omitido por decisión del usuario |
| Documentación operativa | **8** | Runbooks de conciliación, certificación, gobierno y reversión; falta probarlos en un simulacro |

## Anexo: pantallas de conciliación POS (capturas reales)

Capturadas con Playwright sobre la aplicación local (API y client-web en desarrollo, empresa QA, ventas E32 selladas con un certificado de prueba y la DGII inalcanzable). La venta en «Resultado desconocido» se colocó en ese estado con SQL para la foto: la transición la registró el disparador real.

| Captura | Qué muestra |
|---|---|
| `evidencias/pantallas/01-autoridad-fiscal-revision.png` | Configuración → Comprobantes fiscales → Autoridad fiscal: documentos en revisión, tipo «Venta POS» y la insignia «Resultado desconocido». |
| `evidencias/pantallas/02-historial-venta-pos-desconocida.png` | El historial: intercambios con la autoridad y cambios de estado, en palabras y no en códigos. |
| `evidencias/pantallas/03-registrar-track-id.png` | Registrar el Track ID visto en el portal (tras reautenticación). |
| `evidencias/pantallas/04-autorizar-reenvio.png` | Autorizar el reenvío, con motivo obligatorio. |

Las capturas destaparon tres defectos de la tarjeta, ya corregidos: el botón decía «Consultar de nuevo a —», porque la autoridad se leía de un país que esa página no carga; el historial mostraba códigos internos (`TRANSMIT`, `UNKNOWN`, `PENDING`, claves de mensaje) y fechas en formato de EE. UU.; y una venta en «Resultado desconocido» mostraba el mensaje antiguo de contingencia en lugar del motivo vigente.

