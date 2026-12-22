# ADR-0033 · Unidad de trabajo implícita, outbox transaccional e inbox

**Estado:** Aceptada · 2026-12-18 · el alcance de la regla `entity-manager-in-contract` (§1.4), en [ADR-0044](0044-medicion-del-verificador-de-fronteras.md)
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0009](0009-integracion-interna-y-outbox.md) (lo implementa y reemplaza en parte su punto 6), [ADR-0012](0012-seguridad-zero-trust.md), [ADR-0016](0016-confiabilidad-y-observabilidad.md), [ADR-0022](0022-rabbitmq-broker-inicial.md), [ADR-0031](0031-division-del-dominio-de-monetizacion.md) (lo necesita); [04](../04-integracion-interna.md); [guía 16 §4.1](../16-guia-de-modularizacion-y-buenas-practicas.md#41-fundamentos-de-integración-outbox-inbox-y-unidad-de-trabajo)

Este ADR cierra la fase 0 de la guía 16 §4.1. Implementa los puntos 3, 4 y 5 del ADR-0009 y la parte del
ADR-0022 que no depende del broker. Cambia una regla de [04 §1](../04-integracion-interna.md#1-llamadas-tipadas-por-contrato)
y corrige una frase de la guía 16 §4.1 (§4.3 de este ADR).

## Contexto

Cada cifra se midió en el código del 2026-12-18, sin contar pruebas ni migraciones.

### Cómo se comparte hoy una transacción

| Hecho | Cifra |
| --- | --- |
| Transacciones abiertas con `dataSource.transaction(` | 177 |
| Transacciones abiertas con `manager.transaction(` | 33 |
| Transacciones abiertas con envoltorios propios (`workflow-engine`, `pos-offline-numbers`) | 7 |
| Métodos cuyo primer parámetro es `manager: EntityManager` | 185 (165 archivos con un parámetro `manager`) |
| Contratos de `contracts/` que exponen `EntityManager` | 9 archivos: `budget-control`, `ai/provenance`, `transactions/after-commit`, `audit/access-audit`, `ledger-posting`, `exchange-rates`, `closing/period-gate` y dos de `fiscal-records` |
| `createQueryRunner(` fuera de migraciones | 7: tres de infraestructura (`TenantConnectionInterceptor`, `runAsTenantJob`, `runExclusively`), un cerrojo (`session.service.ts:834`) y tres transacciones propias (`enterprise-sso.service.ts:201`, `invoices.service.ts:407`, `analytical-reporting.service.ts:49`) |

La regla vigente de [04 §1](../04-integracion-interna.md#1-llamadas-tipadas-por-contrato) dice: «si la
llamada cruza la transacción del llamador, el contrato lo dice en su firma (recibe el `EntityManager`)».
Es la causa de los 96 parámetros `manager` que cruzan módulos (guía 16 §4.2).

`shared/tenancy/tenant-repository.patch.ts` ya hace que, dentro de una petición o de un trabajo,
`Repository.manager` y `DataSource.transaction` usen la conexión que lleva el inquilino. No conoce la
transacción: conoce la conexión.

### Tres defectos de mecanismo, no de un llamador

1. **Una transacción propia en otra conexión.** La vista previa de la emisión (`previewIssue`) abre su
   propio runner y siempre revierte. Lo que recibe `runner.manager` queda dentro. Lo que usa un
   repositorio inyectado, o abre `dataSource.transaction`, va a la conexión fija de la petición: queda
   fuera de la vista previa y se confirma. Hoy es correcta porque cada función llamada recibe `manager`.
   La propiedad depende de la disciplina de cada llamada, no de la construcción.
2. **Fuera de un contexto de inquilino** (alta, webhooks, control-plane), `dataSource.transaction` toma
   una conexión del pool. Un repositorio inyectado que se use dentro toma otra: su escritura queda fuera
   de la transacción y sobrevive a la reversión.
3. **Los eventos se emiten en proceso, después del commit.** Si el proceso cae entre el `COMMIT` y la
   emisión, el evento se pierde ([04 §2](../04-integracion-interna.md#2-eventos-de-dominio-y-de-integración)).
   `AfterCommitService` lo dice de sí mismo: «It is not a transactional outbox».

El único outbox real es el fiscal (`fiscal_submissions`). Su barrido recorre las empresas una a una
(`forEachTenant`) cada cinco minutos. Sirve para la transmisión fiscal, que intenta primero justo después
del commit. No sirve para un retraso p99 inferior a 5 s con miles de empresas (guía 16 §4.1).

### Lo que ya existe y se reutiliza

- La RLS de [ADR-0005](0005-modelo-de-tenencia.md) y la clasificación de tablas
  (`tenant-table-classification.ts`): toda tabla nueva entra en una categoría o el build falla.
- El patrón de `inbound_mailbox_by_token`: un rol `NOLOGIN NOBYPASSRLS` con una política solo para él,
  y una función `SECURITY DEFINER` estrecha con `search_path` fijo.
- `AfterCommitService`: ejecuta efectos después del `COMMIT` y respeta los savepoints.
- `runAsTenantJob` y `actAsTenantWithin`.
- `@ExclusiveJob()` y `verify:cron-exclusive`.
- Métricas con `prom-client` (`metrics/metrics.service.ts`) y reglas Prometheus en `deploy/monitoring/`.
- La caché compartida en Redis (Keyv) entre réplicas.

## Decisión

### 1. Unidad de trabajo implícita

**1.1 Contrato.** `contracts/transactions/unit-of-work.contract.ts` define `UnitOfWork`, una clase
abstracta usada como token, como `AfterCommit`:

```ts
export abstract class UnitOfWork {
  /** Ejecuta `work` en una transacción; dentro de otra, en un savepoint de ella. */
  abstract run<T>(work: () => Promise<T>, options?: UnitOfWorkOptions): Promise<T>;
  /** Si hay una unidad de trabajo en curso en este contexto asíncrono. */
  abstract isActive(): boolean;
  /** Para un puerto que solo tiene sentido en la transacción del llamador: falla si no la hay. */
  abstract assertActive(operation: string): void;
}

export interface UnitOfWorkOptions {
  /** Ejecuta y revierte siempre: vistas previas y simulaciones. */
  readonly rollbackOnly?: boolean;
  /** Solo en la unidad más externa. */
  readonly isolationLevel?: 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE';
}
```

El contrato no expone `EntityManager`. Los servicios usan sus repositorios inyectados y participan en la
unidad en curso sin recibir nada. Para quien prefiere declararlo, el decorador `@Transactional(options?)`
envuelve un método en `run`.

**1.2 Mecanismo.**

- **El marco de la unidad.** Un `AsyncLocalStorage` propio, en `shared/unit-of-work/`, guarda el marco
  de la unidad en curso: su `EntityManager`, su profundidad y si es solo de reversión.
- **Toda transacción abre un marco.** `EntityManager.prototype.transaction` se envuelve una sola vez, junto
  al parche de tenencia, para que su callback corra dentro de un marco. Así, las 217 transacciones
  existentes ya son unidades de trabajo, sin tocarlas.
- **El orden de resolución.** El parche de tenencia resuelve en este orden: marco vivo, contexto de
  inquilino, valor por defecto. Dentro de una unidad, `Repository.manager`, `DataSource.manager`,
  `DataSource.query`, `DataSource.createQueryBuilder` y `DataSource.transaction` usan el manager del
  marco. Esto corrige los defectos 1 y 2 por construcción.
- **Cuándo un marco está vivo.** Mientras su callback corre y su runner tiene la transacción abierta y no
  se liberó. Después, el trabajo que no se esperó vuelve a la regla anterior, como ya hace `liveJob()`.
- **Anidar.** Una unidad dentro de otra abre un `SAVEPOINT` en el mismo runner, como TypeORM hace hoy. Si
  la interior falla, se deshacen solo sus escrituras y el error sube.
- **`rollbackOnly`.** Ejecuta y revierte siempre. Con ella desaparecen sus efectos posteriores al commit y
  sus filas de outbox.
- **`isolationLevel`.** En una unidad anidada falla: PostgreSQL no cambia el aislamiento dentro de una
  transacción.
- **No hay `REQUIRES_NEW`.** Con RLS, una petición tiene una conexión fija. Una segunda por petición
  duplica el uso del pool y es el bloqueo P-03 que ya se pagó (auditoría 2026-12-14). Lo que debe
  sobrevivir a una reversión se escribe antes o después de la unidad, nunca en una transacción paralela.

**1.3 Las transacciones propias pasan a `run`:**

- la vista previa de la emisión, con `rollbackOnly: true`;
- el alta JIT de SSO;
- la sincronización de la vista analítica.

El cerrojo de `session.service.ts:834` pasa a `@ExclusiveJob()`, que ya existe para eso.

**1.4 Reglas en CI** (`verify:unit-of-work`, nuevo):

| Regla | Qué prohíbe | Línea base |
| --- | --- | --- |
| `manual-transaction` | `createQueryRunner`, `startTransaction`, `commitTransaction` y `rollbackTransaction` fuera de `shared/unit-of-work/`, `shared/tenancy/`, `shared/scheduling/exclusive-job.ts` y las migraciones | 4 (las de §1.3), que llegan a 0 en la implementación |
| `entity-manager-in-contract` | `EntityManager` o `QueryRunner` en `contracts/**` | 9 archivos; solo baja y llega a 0 con el ADR 0032 (por escribir) y los frentes de cada contrato |
| `raw-transaction` | `dataSource.transaction(` o `manager.transaction(` nuevos | 217; solo baja. Ya son unidades de trabajo por §1.2, y se migran a `run` o `@Transactional` cuando cada frente toca su módulo |

**1.5 Nueva regla de 04 §1.** «Si la llamada debe ocurrir en la transacción del llamador, el contrato lo
dice en su documentación y lo comprueba con `UnitOfWork.assertActive`. Nunca recibe `EntityManager`.»

### 2. Outbox transaccional

**2.1 Quién escribe.** Los productores usan `IntegrationEvents.record(...)`, de
`contracts/integration-events/`:

- **Exige una unidad de trabajo** (`assertActive`). Un evento sin su cambio no puede existir.
- **Valida la carga** contra el esquema registrado de su tipo y versión. Si no la cumple, falla y la
  transacción de negocio se revierte (falla cerrado).
- **El inquilino no es un parámetro.** Es la empresa del contexto de RLS de la conexión, el mismo que
  comprueba `WITH CHECK`. Un productor no puede escribir el evento de otra empresa. Cuando una escritura
  afecta a varias empresas, como un cambio de suscripción, se registra **un evento por empresa** con
  `actAsTenantWithin`, en la misma transacción.
- **La carga es mínima.** No lleva secretos y lleva solo los datos que necesitan los consumidores; lo
  grande va por referencia. El límite es de 64 KiB.

**2.2 Sobre** (`libs/shared/types`, guía 16 §4.1):

| Campo | Contenido |
| --- | --- |
| `eventId` | UUIDv7 generado por la aplicación: único y ordenado en el tiempo |
| `eventType`, `schemaVersion` | Nombre en kebab-case, `<agregado>.<hecho en pasado>` (`invoice.issued`, `commercial-state.changed`), y versión entera |
| `occurredAt` | Momento del hecho, dentro de la transacción |
| `tenantId` | Empresa (legal entity) del evento; `null` solo en los de plataforma (§2.6) |
| `aggregateType`, `aggregateId`, `aggregateVersion` | El agregado y su versión. La versión es obligatoria si el agregado tiene estado: con ella el consumidor descarta lo anterior |
| `correlationId`, `causationId`, `traceparent` | Identificador de la petición o del trabajo, el `eventId` que lo causó si nace en un consumidor, y el contexto W3C ([04 §6](../04-integracion-interna.md#6-correlación-y-trazabilidad)) |
| `payload` | La carga, validada |

Cuando sale del proceso (RabbitMQ, webhooks, la plataforma de datos), el sobre se serializa como
**CloudEvents 1.0** en modo estructurado:

- `id` = `eventId`, `time` = `occurredAt`;
- `type` = `virtex.<eventType>`, `dataschema` = `urn:virtex:events:<eventType>:v<N>`;
- `subject` = `<aggregateType>/<aggregateId>`;
- el resto va en extensiones: `tenantid`, `aggregateversion`, `correlationid`, `causationid` y
  `traceparent`.

**2.3 Registro de esquemas** (`libs/shared/types/src/lib/integration-events/`):

- **Un esquema JSON por versión.** Cada tipo y versión tiene su JSON Schema (draft 2020-12), su tipo
  TypeScript y un ejemplo válido. Se valida con `ajv`, que pasa a ser dependencia directa.
- **Una versión publicada no cambia.** Su hash queda en `integration-events.lock.json`. Cualquier cambio,
  aunque sea compatible, es una versión nueva con un *upcaster* de la anterior. Es más estricto que una
  comprobación de compatibilidad y se verifica con un hash.
- **Expandir y contraer.** Primero los consumidores entienden la versión nueva. En la versión siguiente,
  los productores la emiten. La anterior se retira dos versiones después (guía 16 §4.1), y nunca mientras
  queden mensajes suyos dentro de la retención.
- **El consumidor recibe siempre la última versión,** con los upcasters aplicados en la entrega.
- **`verify:integration-events`** comprueba en CI:
  - el lock;
  - la cadena completa de upcasters;
  - los ejemplos contra sus esquemas;
  - nombres de consumidor únicos.

  `contracts/business-events` queda como reexportación durante la migración y después desaparece: no hay
  dos fuentes de verdad.

**2.4 Tabla `outbox_messages`.** Lleva las columnas de [04 §3](../04-integracion-interna.md#3-outbox-transaccional)
y estas:

- `seq`, de una secuencia, para el orden por agregado;
- `aggregate_version`;
- `traceparent`;
- el estado de entrega: `lease_owner`, `leased_until`, `dead_at` y `failed_consumers`.

Además:

- **Particionada por día** sobre `occurred_at`, con clave primaria `(occurred_at, id)`. Una partición
  `DEFAULT` recoge lo que caiga fuera de rango y alerta si no está vacía.
- **Índices parciales:** pendientes por `(next_attempt_at, seq)` y orden por agregado por
  `(aggregate_type, aggregate_id, seq)`, ambos solo sobre lo no publicado y no muerto.
- **RLS en la tabla y en cada partición:** `ENABLE` y `FORCE`, y la política `tenant_isolation` estándar.
  Así, una consulta directa a una partición también queda aislada, y la clasificación la ve como
  PROTECTED sin excepciones.
- **Retención.** Lo publicado se guarda 30 días. Una partición se borra entera cuando pasa la retención y
  todo lo suyo está publicado. Una partición con pendientes o muertos nunca se borra: alerta.
- **Mantenimiento.** `outbox_maintain_partitions()` es una función `SECURITY DEFINER` del dueño de la
  tabla, que llama un `@Cron` diario con `@ExclusiveJob()`. Crea siete días por delante, pone la RLS en
  cada partición nueva y borra las vencidas.

**2.5 Relay:**

- **Dónde corre.** En cada réplica de la API, como un bucle que arranca con la aplicación y se detiene con
  ella. No es un cron: varias réplicas trabajan a la vez sin pisarse.
- **Reclamo.** Con `outbox_claim(...)`, `SECURITY DEFINER`, cuyo dueño es el rol `virtex_outbox_relay`
  (`NOLOGIN NOBYPASSRLS`, con políticas solo para él), como `inbound_mailbox_by_token`. Reclama con
  `FOR UPDATE SKIP LOCKED` los mensajes que cumplen todo esto:
  - vencidos y sin concesión vigente;
  - ni publicados ni muertos;
  - **sin un mensaje anterior pendiente del mismo agregado.**

  Esta última condición da el orden por agregado con cualquier número de réplicas, sin elegir líder. El
  reclamo da una concesión de 120 s y suma un intento.
- **Liquidación.** Con `outbox_settle(...)`, que marca publicado, reintento o muerto. Solo vale si la
  concesión sigue siendo de quien liquida: un relay cuya concesión venció no pisa a otro.
- **Entrega.** El relay no lee empresa por empresa. Entrega cada mensaje en el contexto de su empresa
  (`runAsTenantJob`), así que la RLS gobierna los efectos del consumidor ([04 §3](../04-integracion-interna.md#3-outbox-transaccional)).
- **Reintentos.** Espera de `min(15 min, 2 s · 2^(n−1))` con *jitter* parcial. A los 15 intentos el
  mensaje queda muerto y se alerta a su responsable.
- **Versión desconocida.** Un relay que no conoce el tipo o la versión de un mensaje, porque es una
  réplica antigua durante un despliegue, lo suelta sin gastar intento. Nunca lo marca muerto.
- **Despacho inmediato tras el commit:**
  - El escritor registra, en el `AfterCommit` de la transacción, los ids que escribió.
  - El relay de esa réplica los reclama al instante, por la misma función y con la misma regla de orden.
  - Así, la latencia normal es de milisegundos y no depende de la cola.
  - El bucle recoge lo demás: una caída, un fallo, otra réplica. Consulta cada 250 ms mientras encuentra
    trabajo y cada segundo cuando no.
  - Dentro de un trabajo (`runAsTenantJob`), el despacho inmediato solo avisa al bucle: pedir una segunda
    conexión desde un trabajo es el bloqueo P-03.
- **Concurrencia y apagado.** La concurrencia por réplica es `OUTBOX_RELAY_CONCURRENCY`, cuatro por
  defecto y muy por debajo del pool. Al apagarse, el relay deja de reclamar, termina lo que tiene en curso
  dentro de un plazo y deja que el resto de las concesiones venzan.

**2.6 Eventos de plataforma.** Son los eventos sin empresa: identidad, sesión y alta.

- Van a la misma tabla, con `organization_id NULL`.
- Una política solo de inserción los permite desde un contexto **sin** inquilino. Dentro de una empresa
  no se pueden escribir.
- Ningún rol de la aplicación los lee: solo las funciones del relay.
- Sus consumidores corren sin contexto de inquilino.

### 3. Inbox

- **Tabla `inbox_messages`:**
  - clave primaria `(consumer, message_id, occurred_at)`. Una reentrega lleva el mismo `occurred_at`,
    así que la clave deduplica dentro de la partición;
  - columnas `organization_id`, `event_type` y `processed_at`;
  - particionada por día, con la misma RLS que el outbox y la política simétrica para los eventos de
    plataforma;
  - retención de 35 días: más que los 30 del outbox, para que una reproducción dentro de la ventana siga
    deduplicada.
- **El bus abre la unidad de trabajo de cada entrega.** En ella van el `INSERT … ON CONFLICT DO NOTHING`
  del inbox y el efecto del consumidor. Si la fila ya existía, el efecto no se aplica. Dos entregas
  simultáneas se serializan en el índice único.
- **Cada consumidor se declara** con `@IntegrationEventHandler(tipo, { consumer, phase })`, de
  `contracts/integration-events/`:
  - `consumer` es un nombre estable `<carpeta>.<propósito>`: es la clave del inbox, y repetirlo impide
    arrancar;
  - el bus descubre los manejadores al arrancar.
- **Fases del consumidor:**
  - **`after-commit`:** corre en el despacho inmediato, antes de que termine la petición del productor,
    con un presupuesto de 2 s. Pasado el presupuesto, la petición sigue y la entrega termina en segundo
    plano. Es para efectos baratos e idempotentes que deben notarse en la petición siguiente: las
    generaciones de caché del [ADR-0031](0031-division-del-dominio-de-monetizacion.md) §6.
  - **`background`** (por defecto): corre justo después del commit, sin retrasar la respuesta.

  Las dos fases pasan por el mismo outbox y el mismo inbox. El «doble camino» del ADR-0031 §6 es un solo
  mecanismo: el intento inmediato y el reintento duradero son la misma entrega, así que entregar dos veces
  no tiene efecto.
- **Lo que un evento desencadena se hace dentro del consumidor,** reintentado por el relay y deduplicado
  por el inbox.
  - Un consumidor no encola un trabajo BullMQ tras su commit: una caída en ese intervalo lo perdería, y el
    inbox impediría la reentrega.
  - Un efecto externo (correo, autoridad, webhook) va a una tabla de entregas del propio contexto, como
    `fiscal_submissions`, con una clave de idempotencia derivada de `eventId`. Nunca se llama a un tercero
    dentro de la transacción ([04 §7](../04-integracion-interna.md#7-límites-de-transacción)).
- **Desorden.** Un mensaje muerto rompe el orden de su agregado. Por eso un consumidor con estado compara
  `aggregateVersion` e ignora lo anterior.
- **Plazo.** Cada entrega tiene 60 s por defecto, menos que la concesión, y renueva la concesión mientras
  dura. Un consumidor que necesite más lo declara.
- **Consumidor nuevo.** Recibe los mensajes desde su despliegue. Si necesita los anteriores, se reproduce
  el intervalo (§4.4).

### 4. `MessageBus` y transportes

**4.1 Puerto** (`shared/messaging/ports/message-bus.port.ts`): `publish(message)` y `subscribe(consumer,
handler)`.

- Solo el relay publica. Los módulos registran en el outbox y nunca llaman al bus.
- `publish` termina cuando el mensaje queda entregado de forma duradera en su destino. Si no, falla
  nombrando a los consumidores que fallaron.

**4.2 Adaptador en proceso (ahora).**

- Entrega a cada consumidor suscrito de la réplica, cada uno en su unidad de trabajo y con su fila de
  inbox.
- Termina cuando todos lo procesaron, en esta entrega o antes.
- Si uno falla, el relay reintenta el mensaje entero; los que ya lo procesaron lo saltan por el inbox.
- Es duradero porque el estado vive en PostgreSQL, no en memoria.

**4.3 BullMQ no es un adaptador del bus.** Esto reemplaza el punto 6 del ADR-0009 en lo que se refiere a
BullMQ, y corrige la guía 16 §4.1.

- Si el relay marca publicado al encolar, una conmutación por error de Redis con réplica asíncrona puede
  perder un trabajo ya confirmado, y el outbox lo daría por entregado.
- Si espera a que el trabajo termine, BullMQ solo añade un salto.

BullMQ sigue para los trabajos ([ADR-0022](0022-rabbitmq-broker-inicial.md), punto 6).

**4.4 RabbitMQ (entrega 1.6, ADR-0022).** Llega cuando haya un consumidor fuera del proceso: celdas,
motor de flujos, webhooks o la plataforma de datos.

- El relay publica con *publisher confirms* y marca publicado al recibir la confirmación.
- Los consumidores, también los del monolito, leen de sus colas *quorum*, con *single active consumer*
  por partición.
- El inbox es el mismo, y el despacho inmediato sigue para los consumidores `after-commit` de la réplica.
- Cambiar de transporte no toca productores ni consumidores: la tabla es el contrato.

**4.5 Operación** (`shared/messaging/operations/`):

- **Mensajes muertos.** Se ven en la vista de operador del panel de jobs: tipo, empresa, consumidores que
  fallaron, último error e intentos. Es la «cola de mensajes fallidos» de la guía 16 §4.1, sin mezclarse
  con los trabajos de cada empresa.
- **Reproducir.** Un mensaje, o un filtro de tipo, consumidor y fechas, exige permiso de plataforma y
  step-up, y queda auditado. Reproducir pone el mensaje pendiente otra vez, y quien ya lo procesó lo salta.
- **Métricas:**

  | Métrica | Por |
  | --- | --- |
  | `messaging_outbox_delivery_lag_seconds` (histograma) | tipo |
  | `messaging_outbox_pending` | — |
  | `messaging_outbox_oldest_pending_seconds` | — |
  | `messaging_outbox_dead_letters` | tipo y consumidor |
  | `messaging_consumer_duration_seconds` | consumidor |
  | `messaging_consumer_failures_total` | consumidor |
  | `messaging_outbox_default_partition_rows` | — |

- **Alertas** (`deploy/monitoring/messaging-alerts.yml`):

  | Alerta | Condición |
  | --- | --- |
  | Retraso | p99 > 5 s durante 10 min (guía 16 §4.1) |
  | Atasco | Pendiente más antiguo > 5 min |
  | Mensajes muertos | Más de 0 |
  | Mantenimiento de particiones | Partición `DEFAULT` con filas |

### 5. Qué eventos van al outbox

**Regla de clasificación:**

| Clase | Definición | Va |
| --- | --- | --- |
| Evento de integración | Otro contexto reacciona, y perderlo es un defecto | Al outbox |
| Evento de dominio | Dentro del contexto | Se queda como llamada o evento tipado del módulo, en la transacción |
| Señal efímera | Presencia, o aviso al socket de algo ya guardado | En proceso, como mucho una vez. Nunca es el único registro de nada |
| Auditoría | No es un evento | La escribe el puerto de rastro en la misma unidad de trabajo (guía 16 §4.18, ADR 0041 por escribir) |

**Inventario del 2026-12-18 y destino:**

| Familia | Emisores | Destino |
| --- | --- | --- |
| `BUSINESS_EVENTS` (15) | `invoices`, `sales/quotes`, `customers`, `customer-payments`, `procurement`, `accounts-payable`, `journal-entries`, aprobaciones | Outbox; versión 1 = la carga actual |
| Facturación fuera del catálogo: `invoice.debit-note-created`, `invoice.cancelled`, `invoice.fiscal-reissued` | `invoices`, `invoice-rejection` | Outbox; entran al catálogo |
| Nómina: `PAYROLL_RUN_CALCULATED`, `APPROVED`, `PAID` | `payroll-run.service` | Outbox |
| Presupuesto: `BUDGET_EXCEEDED` | `contracts/budget-control` | Outbox |
| IA: `AI_RUN_FINDINGS`, `AI_REPORT_READY`, `AI_BUDGET_THRESHOLD` | `ai` | Outbox |
| Monetización: `saas.limit_reached` y `saas.limit_warning`, que pasan a `quota.threshold-reached`; y `commercial-state.changed`, nuevo | `saas`, que pasa a entitlements; control-plane | Outbox ([ADR-0031](0031-division-del-dominio-de-monetizacion.md)) |
| Pagos: `billing.payment_succeeded`, `billing.payment_failed` | adaptadores de pago | Outbox, uno por empresa |
| Alta: `registration.payment_completed` | adaptadores de pago | Outbox; evento de plataforma |
| `organization.created`, `MEMBER_JOINED` | `organizations`, `auth.facade` | Outbox |
| Identidad y sesión: `AuthEvents.*`, `security.suspicious_travel`, `user.admin.email-changed` | `auth`, `users` | Lo auditable, al puerto de rastro. Los avisos de seguridad, al outbox como eventos de plataforma. Se hace en el frente de identidad (guía 16 §4.4) |
| Presencia: `user.status.changed`, `user.force-logout` | `users` | En proceso, efímero. La fuente de verdad son las sesiones revocadas en la base |

El ADR-0022 preveía migrar los quince eventos en la entrega 1.6. Se adelanta, porque ya no depende del
broker: el adaptador en proceso da la misma garantía.

### 6. Orden de implementación

Cada paso es un PR y no mezcla mover con cambiar comportamiento (guía 16, principio 12).

1. **Unidad de trabajo** (§1): contrato, marcos, parche, `@Transactional`, las tres transacciones propias
   y el cerrojo, y `verify:unit-of-work`.
2. **Registro de esquemas** (§2.3) y `verify:integration-events`.
3. **Migración** de tablas, rol, funciones y particiones, con su clasificación y sus pruebas de RLS.
4. **Escritor, relay, bus en proceso, inbox, decorador de consumidor, métricas, alertas y operación.**
5. **Pruebas de salida** (§«Cómo se verifica»).
6. **Productores:**
   - `commercial-state.changed` y `quota.threshold-reached`, con el frente de monetización;
   - después, cada familia de §5 con sus consumidores, un PR por grupo de productores;
   - identidad, en la guía 16 §4.4.
7. **RabbitMQ** en la entrega 1.6.

## Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| Seguir pasando `manager` | Es el defecto: la propiedad depende de que cada llamada lo recuerde. |
| La librería `typeorm-transactional` | Parchea los mismos accesores sin conocer el parche de tenencia: dos parches compitiendo por los mismos prototipos. El nuestro son unas cien líneas con pruebas. |
| `REQUIRES_NEW` | Dos conexiones por petición: el bloqueo P-03. |
| BullMQ como transporte | Puede perder un trabajo confirmado y el outbox lo daría por entregado (§4.3). |
| RabbitMQ ya, para los consumidores del monolito | Añade un salto de red y una dependencia de operación sin ningún consumidor fuera del proceso. El disparador del ADR-0022 es la entrega 1.6. |
| Un relay por empresa con `forEachTenant` | Una consulta por empresa en cada vuelta: no llega a p99 < 5 s. |
| Un rol del relay con `BYPASSRLS` | Demasiado amplio. Ya existe el patrón de función estrecha. |
| `LISTEN/NOTIFY` | Necesita una conexión dedicada por réplica y no sobrevive a un *pooler* que fija conexiones. El despacho inmediato da la misma latencia en la réplica; el sondeo cubre el resto. |
| CDC con Debezium | Es el estándar a gran escala, pero exige Kafka Connect o similar (el ADR-0022 no adopta Kafka por anticipación). Puede sustituir al relay más adelante sin tocar productores ni consumidores. |
| Una fila por consumidor al escribir, como el registro de publicaciones de Spring Modulith | Multiplica las escrituras de la transacción de negocio y ata al productor a la lista de consumidores. El inbox da la misma terminación por consumidor. |
| Sin particiones, borrando lo viejo | Hinchazón y presión de *vacuum* con volumen. La guía 16 §4.1 pide particionar. |
| `zod` para los esquemas | Solo vale en TypeScript. JSON Schema es el estándar interoperable (CloudEvents, AsyncAPI). |
| Esquemas que cambian con comprobación de compatibilidad | Más complejo y menos estricto que versiones congeladas con upcasters. |

## Consecuencias

- **Coste de escritura.** Cada evento es un `INSERT` más en la transacción del productor. Los consumidores
  `after-commit` retrasan la respuesta como mucho su presupuesto.
- **Conexiones.** Cada réplica usa hasta `OUTBOX_RELAY_CONCURRENCY` conexiones más para entregar.
- **Operación nueva:** mensajes muertos, particiones, retención y cuatro alertas.
- **Documentos que cambian:**
  - 04: la regla de §1 cambia (§1.5), §3 suma columnas y §4 dice «en proceso, desde el outbox», en el
    mismo commit que la implementación (ADR-0001, punto 4);
  - la guía 16 §4.1 deja de mencionar un adaptador BullMQ;
  - el ADR-0031 §6 nombra los eventos como §2.2.
- **Contratos.** Ningún contrato nuevo recibe `EntityManager`. Los nueve que lo hacen hoy bajan a cero con
  sus frentes.

## Estado en el código

Nada de esto existe todavía. Existen las piezas de §«Lo que ya existe y se reutiliza». Siguen en proceso,
después del commit, los eventos de §5.

## Cómo se verifica

- **Unidad de trabajo:**
  - anidar abre un savepoint;
  - `rollbackOnly` no deja filas, ni efectos, ni outbox;
  - el aislamiento en una unidad anidada falla;
  - un marco cerrado vuelve a la regla anterior;
  - un repositorio inyectado y `dataSource.query` participan en la unidad, también fuera de un contexto de
    inquilino y dentro de una vista previa.
- **RLS, como `virtex_app`:**
  - una empresa no lee el outbox ni el inbox de otra;
  - nadie de la aplicación lee los eventos de plataforma;
  - una partición consultada directamente también aísla;
  - no se escribe el evento de otra empresa.
- **Relay:**
  - dos relays concurrentes respetan el orden por agregado;
  - una concesión vencida se reclama otra vez;
  - quien no tiene la concesión no liquida;
  - la versión desconocida se suelta;
  - el mantenimiento crea y borra particiones y pone la RLS en las nuevas.
- **Salida de la guía 16 §4.1:**
  - una prueba con un proceso hijo que se mata (`SIGKILL`) entre el commit y la publicación demuestra que
    el evento se entrega;
  - la doble entrega no tiene doble efecto;
  - el desorden deja el mismo estado final;
  - una carga inválida revierte la transacción de negocio;
  - la métrica de retraso tiene su alerta.
- **CI:** `verify:unit-of-work` y `verify:integration-events`; la clasificación de tablas incluye las
  nuevas; `verify:rls` y `verify:rls-runtime` las cubren.
