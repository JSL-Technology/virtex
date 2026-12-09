# ADR-0016 · SLO, presupuestos de error, RPO/RTO por criticidad y OpenTelemetry

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [09 §3-6](../09-calidad-y-confiabilidad.md), [06](../06-infraestructura-y-operacion.md)

## Contexto

Prometer disponibilidad sin medirla es una promesa sin evidencia. Hoy hay métricas Prometheus y un
identificador de petición, sin trazas ni alertas.

## Decisión

1. **SLO** por producto y servicio con su SLI, ventana de 28 días, presupuesto de error y política
   cuando se agota. Objetivos iniciales: 99,95 % para las aplicaciones principales y las operaciones
   críticas del POS, RPO ≤ 5 min y RTO ≤ 60 min para los servicios críticos.
2. RPO y RTO finales por criticidad de dominio ([09 §4](../09-calidad-y-confiabilidad.md)).
3. **OpenTelemetry** para trazas, métricas y registros, con contexto W3C de punta a punta.
4. Tableros, alertas con responsable, runbooks y simulacros.
5. Ningún SLA comercial sin la evidencia operativa que lo respalde.

## Consecuencias

La confiabilidad se gestiona con datos: un servicio sin presupuesto de error deja de recibir
funciones nuevas hasta recuperarlo.

## Estado en el código

`metrics` (`prom-client`), `shared/observability/request-id.ts`. Sin OpenTelemetry, SLO ni alertas.

## Cómo se verifica

Desde la fase 1: una venta trazada de punta a punta y los SLO medidos en el piloto de Retail.
