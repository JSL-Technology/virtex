# ADR-0002 · NestJS + Angular sobre TypeScript

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [ADR-0003](0003-monolito-modular.md), [01](../01-c4-contexto-y-contenedores.md)

## Contexto

La propuesta de plataforma dejaba «a evaluar» Java/Kotlin con Spring o .NET para el backend y React
con Next.js para el frontend. El producto ya funciona sobre NestJS y Angular, con 4.690 pruebas de
API contra PostgreSQL, 1.430 de cliente y verificadores vivos.

## Decisión

Se conserva el stack: **NestJS (Fastify) en el backend, Angular (standalone, signals) en el
frontend, TypeScript en ambos, Nx como monorepo**. Python se mantiene para el motor de IA.

## Consecuencias

- Un solo lenguaje entre cliente y servidor permite compartir tipos y contratos (`libs/shared`).
- Cambiar de framework sería reescribir lo verificado sin ganar una capacidad.
- La calidad no la da el stack: la dan las fronteras, las pruebas y la operación de este plan.

## Estado en el código

`apps/backend/api` (NestJS), `apps/core/client-web` y `apps/pos` (Angular), `apps/desktop`
(Electron), `apps/ai-engine` (Python), `libs/shared/*`.

## Cómo se verifica

`verify:boot` (el grafo de módulos de Nest resuelve), compilación AOT de los clientes y las suites en
CI.
