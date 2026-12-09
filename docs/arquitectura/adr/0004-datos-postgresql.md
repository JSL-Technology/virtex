# ADR-0004 · PostgreSQL como núcleo transaccional

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0018](0018-datos-analitica-e-ia.md), [02](../02-tenencia-y-datos.md)

## Contexto

VIRTEX necesita consistencia transaccional fuerte para el dinero y el inventario, aislamiento por
empresa en la base y un modelo relacional rico. Dividir la información en varios motores solo
porque hay muchos módulos añadiría inconsistencia sin beneficio.

## Decisión

| Área | Decisión |
|---|---|
| Transaccional | PostgreSQL (16 o superior) |
| Aislamiento | RLS por empresa legal más autorización en el backend |
| Acceso a datos | TypeORM, mientras cumpla los requisitos (migraciones versionadas, transacciones, consultas explícitas donde haga falta) |
| Caché | Redis |
| Archivos y documentos | Almacenamiento de objetos detrás de un puerto |
| Búsqueda avanzada | PostgreSQL hasta que la carga justifique un motor especializado (ADR propio) |
| Mensajería | Outbox + broker intercambiable (ADR-0009) |
| Analítica | Almacén separado de la transaccional (ADR-0018) |
| Migraciones | Versionadas, automatizadas, reversibles cuando sea viable, compatibles hacia atrás durante una versión |

## Consecuencias

Toda la integridad que la base puede garantizar se declara en la base: claves foráneas, únicos,
CHECK, disparadores de inmutabilidad. El escalado de lectura va a réplicas y la analítica a su almacén.

## Estado en el código

242 tablas, FORCE RLS en 190, migraciones en `apps/backend/api/src/app/database/migrations`,
`check:schema-drift` sin deriva más allá de tres objetos documentados que TypeORM no puede modelar.

## Cómo se verifica

`check:schema-drift`, `verify:migration-identities`, `verify:upgrade-path`, `verify:rls`, la reversión
de cada migración nueva y las suites de integración contra PostgreSQL real.
