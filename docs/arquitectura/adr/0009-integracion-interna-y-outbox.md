# ADR-0009 · Llamadas tipadas, eventos de dominio y outbox transaccional

**Estado:** Aceptada · 2026-11-29 · broker elegido: RabbitMQ ([ADR-0022](0022-rabbitmq-broker-inicial.md))
**Decide:** responsable del producto
**Relacionados:** [04](../04-integracion-interna.md), [ADR-0017](0017-api-publica-y-marketplace.md)

## Contexto

Los eventos de negocio se emiten hoy por un bus en proceso después del commit: si el proceso cae en
medio, se pierden. Los webhooks, la plataforma de datos y una futura extracción necesitan entrega
fiable.

## Decisión

1. **Llamadas tipadas** por contrato (`contracts/`) cuando el llamador necesita la respuesta en su
   transacción.
2. **Eventos de dominio** dentro de un contexto; **eventos de integración** versionados hacia los
   demás y hacia fuera.
3. **Outbox transaccional**: el evento de integración se escribe en la misma transacción que el
   cambio; un relay lo publica; entrega al menos una vez y orden por agregado.
4. **Consumidores idempotentes** con un registro de mensajes procesados (inbox).
5. Identificadores de correlación y causalidad en cada mensaje.
6. Un puerto `MessageBus` con adaptadores: ahora en proceso y BullMQ; un broker distribuido cuando la
   carga medida lo justifique. **No se adopta Kafka por anticipación.**

## Consecuencias

Ningún evento se pierde por una caída; los efectos no se duplican por un reintento; cambiar de broker
es un adaptador nuevo.

## Estado en el código

Quince eventos en `contracts/business-events`, emitidos después del commit. La transmisión fiscal ya
tiene outbox propio (`fiscal_submissions`); las escrituras HTTP son idempotentes (`idempotency_records`).
Los eventos para programas de fuera (`contracts/integration-events`) se escriben en la transacción que
los produce, en `integration_events`, con una entrega por destino en `webhook_deliveries`, y se envían
después. Las pruebas que dejan un envío a medias y comprueban la entrega están en
`integrations/webhooks/webhooks.integration.spec.ts`. Los eventos entre módulos siguen siendo en
memoria.

## Cómo se verifica

En la fase 1: prueba que mata el proceso entre el commit y la publicación y comprueba la entrega,
prueba de doble entrega sin doble efecto y validación de esquemas de eventos en CI.
