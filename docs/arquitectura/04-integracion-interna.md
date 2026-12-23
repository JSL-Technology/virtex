# 04 · Integración interna

Decisión: [ADR-0009](adr/0009-integracion-interna-y-outbox.md). Dos formas de hablar entre módulos:
**llamadas tipadas** cuando quien llama necesita la respuesta dentro de su transacción, y **eventos**
cuando un hecho ya ocurrido interesa a otros. Nada más: ni lecturas de tablas ajenas ni servicios
inyectados de otro dominio.

## 1. Llamadas tipadas por contrato

| Patrón | Cuándo | Ejemplos vigentes |
|---|---|---|
| **Registro** en `contracts/` que el módulo dueño implementa y registra al arrancar | El llamador no puede depender del dueño (un módulo operativo y Contabilidad) | `LedgerPostingRegistry`, `PeriodGateRegistry`, `CloseReadinessRegistry`, `ClosingBlockerRegistry`, `BudgetControlRegistry`, `ApprovalSourceRegistry` |
| **Clase abstracta como token** en `contracts/`, enlazada por el dueño con `useExisting` | Datos de referencia o servicios de plataforma que cualquiera puede consumir | `ExchangeRates` (tasas de cambio, `ffd1e15f`), `AfterCommit` (efectos tras confirmar la transacción) |
| **Puerto** del propio módulo (`ports/`) con adaptadores | Infraestructura sustituible | Almacenamiento, proveedor de pago, transporte de tasas oficiales, transmisión fiscal por régimen |

Reglas:

- El contrato habla el vocabulario del negocio y nunca expone entidades ni repositorios.
- Si la llamada cruza la transacción del llamador, el contrato lo dice en su firma (recibe el
  `EntityManager`). Es la única forma permitida de compartir una transacción entre módulos.
- Un registro sin implementación registrada **falla cerrado**: no se contabiliza en un período sin
  saber si está abierto.

## 2. Eventos de dominio y de integración

| Tipo | Alcance | Garantía | Contrato |
|---|---|---|---|
| Evento de dominio | Dentro del contexto que lo emite | Síncrono, dentro de la transacción | Tipo del propio módulo |
| Evento de integración | Otros contextos, procesos del motor de flujos, webhooks, la plataforma de datos | **Al menos una vez**, ordenado por agregado, por el outbox | `contracts/business-events` con nombre, versión y esquema |

**Hoy.** Quince eventos de negocio (`BUSINESS_EVENTS`: factura creada y emitida, cobro recibido,
asiento contabilizado, aprobación decidida…) se emiten por el bus en proceso **después** del commit.
Si el proceso cae entre el commit y la emisión, el evento se pierde: entrega «como mucho una vez».
La transmisión fiscal sí tiene outbox propio (`fiscal_submissions`), que se registra en la misma
transacción que la factura.

## 3. Outbox transaccional

```mermaid
sequenceDiagram
  participant S as Servicio del módulo
  participant DB as PostgreSQL
  participant R as Relay del outbox
  participant B as MessageBus
  participant C as Consumidor
  S->>DB: escribe el cambio de negocio
  S->>DB: inserta el mensaje en outbox_messages (misma transacción)
  DB-->>S: commit
  R->>DB: SELECT … FOR UPDATE SKIP LOCKED (pendientes)
  R->>B: publica (clave de partición = agregado)
  R->>DB: marca publicado
  B->>C: entrega
  C->>DB: inserta en inbox_messages (consumidor, id) — único
  C->>DB: aplica el efecto en la misma transacción
```

Tabla `outbox_messages`: `id`, `organization_id`, `aggregate_type`, `aggregate_id`, `event_type`,
`event_version`, `payload` (JSON validado contra el esquema del evento), `occurred_at`,
`correlation_id`, `causation_id`, `published_at`, `attempts`, `next_attempt_at`, `last_error`. Con RLS
como cualquier tabla de empresa; el relay lee en el contexto de cada empresa.

Tabla `inbox_messages`: clave única (`consumer`, `message_id`). Un consumidor que recibe dos veces el
mismo mensaje lo detecta por la clave y no aplica el efecto dos veces.

Orden: por agregado (una factura, un asiento), no global. Los reintentos usan espera exponencial con
tope; un mensaje que agota los reintentos pasa a revisión y alerta a su responsable.

## 4. Abstracción de mensajería

Puerto `MessageBus` con dos operaciones (`publish`, `subscribe`) y adaptadores:

| Etapa | Adaptador | Justificación |
|---|---|---|
| Hoy | En proceso, después del commit (sin outbox) | Lo que hay; puede perder un evento si el proceso cae ([§2](#2-eventos-de-dominio-y-de-integración)) |
| Entrega 1.6 | **RabbitMQ** ([ADR-0022](adr/0022-rabbitmq-broker-inicial.md)), en Amazon MQ salvo que una medición lo impida, con colas *quorum*, *publisher confirms* y cola de mensajes muertos | Broker inicial decidido el 2026-11-29: entrega al menos una vez desde el outbox, orden por agregado |
| Solo con un ADR y carga medida | Kafka u otro | Retención larga, reproceso, muchos consumidores independientes |

BullMQ sobre Redis sigue para los **trabajos** internos (tareas programadas, segundo plano), que no
son eventos de integración ni sustituyen al outbox.

**No se instala Kafka por anticipación.** El outbox y el puerto hacen que el cambio de broker sea un
adaptador nuevo y una migración de consumidores, no una reescritura.

## 5. Idempotencia

| Superficie | Mecanismo | Estado |
|---|---|---|
| Peticiones HTTP que escriben | Cabecera `Idempotency-Key`, registros en `idempotency_records` | Existe |
| Asientos del sistema | `idempotency_key` en el asiento (`invoice:<id>:revenue`, `fixed-asset-disposal:<id>`…) | Existe |
| Consumidores de eventos | `inbox_messages` | Fase 1 |
| Webhooks salientes | Identificador del evento (`webhook-id`) estable en cada reintento y reenvío | Existe ([10](10-apis-e-integraciones.md)) |

## 6. Correlación y trazabilidad

- Cada petición tiene un identificador (`shared/observability/request-id.ts`). En la fase 1 se
  adopta el estándar W3C Trace Context (`traceparent`) con OpenTelemetry (ADR-0016).
- El identificador viaja a las colas, al outbox (`correlation_id`, `causation_id`), a los registros y
  a la auditoría, de modo que una venta se sigue desde el clic hasta el asiento, la transmisión
  fiscal y el webhook.

## 7. Límites de transacción

1. Una transacción no abarca más de un agregado de otro módulo, y solo por contrato.
2. Ninguna llamada a un tercero ocurre dentro de una transacción de base de datos: va al outbox o se
   ejecuta después del commit (como la transmisión del e-CF).
3. Lo que debe ocurrir junto con el cambio (el asiento de una factura, el movimiento de inventario
   de una venta) está en la misma transacción. Lo que puede ocurrir después (una notificación, un
   proceso de flujo) es un evento.
