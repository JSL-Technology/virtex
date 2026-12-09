# ADR-0022 · RabbitMQ como broker inicial, con outbox transaccional e idempotencia

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [ADR-0009](0009-integracion-interna-y-outbox.md) (elige su broker), [04](../04-integracion-interna.md), [ADR-0020](0020-aws-proveedor-cloud.md)

## Contexto

ADR-0009 decidió las dos formas de hablar entre módulos: llamadas tipadas y eventos. Los eventos de
integración salen por un outbox transaccional, se consumen de forma idempotente y pasan por el
puerto `MessageBus`. Faltaba el broker que entrega esos eventos entre procesos.

## Decisión

1. **RabbitMQ** es el broker inicial de los eventos de integración, detrás del puerto `MessageBus`.
   Ningún módulo importa un cliente de RabbitMQ: solo el adaptador.
2. **Outbox transaccional** ([04 §3](../04-integracion-interna.md)): el evento se escribe en
   `outbox_messages` en la misma transacción que el cambio de negocio. Un relay lo publica con
   *publisher confirms* y lo marca como publicado. Sin outbox no hay evento.
3. **Idempotencia** en el consumidor: `inbox_messages` con clave única (consumidor, id del mensaje).
   El efecto se aplica en la misma transacción que la inserción en el inbox. Entregar dos veces es
   normal; aplicar dos veces, un defecto.
4. **Durabilidad y orden:**
   - colas *quorum*, las únicas replicadas y duraderas en RabbitMQ 4;
   - orden por agregado, no global: partición por clave con *single active consumer*;
   - reintentos con espera exponencial y tope;
   - cola de mensajes muertos con alerta a su responsable.
5. **Despliegue**: Amazon MQ para RabbitMQ (ADR-0020), salvo que una medición o un límite del
   servicio lo impidan. Entonces se usa RabbitMQ autogestionado en contenedores, sin cambiar el
   adaptador.
6. BullMQ sobre Redis sigue para los **trabajos** internos de un proceso: tareas programadas,
   procesamiento en segundo plano. Un trabajo no es un evento de integración y no sustituye al
   outbox.
7. Kafka u otro broker solo con un ADR nuevo, respaldado por la carga medida que lo pida: retención
   larga, reproceso o muchos consumidores independientes. No se instala por anticipación.

## Consecuencias

- La entrega «al menos una vez» queda garantizada por construcción, y cambiar de broker es escribir
  un adaptador nuevo y migrar los consumidores.
- Los quince eventos de negocio que hoy se emiten en proceso después del commit, y que pueden
  perderse si el proceso cae ([04 §2](../04-integracion-interna.md)), migran al outbox en la entrega
  1.6.

## Estado en el código

Eventos de negocio en proceso, después del commit. Colas BullMQ sobre Redis. Outbox propio de la
transmisión fiscal (`fiscal_submissions`). No hay `outbox_messages`, `inbox_messages`, puerto
`MessageBus` ni RabbitMQ.

## Cómo se verifica

Pruebas de la entrega 1.6:

- un evento escrito en la transacción se entrega aunque el proceso caiga entre el commit y la
  publicación;
- un consumidor que recibe dos veces el mismo mensaje aplica el efecto una sola vez;
- el orden se mantiene por agregado;
- un mensaje que agota los reintentos llega a la cola de muertos y alerta.
