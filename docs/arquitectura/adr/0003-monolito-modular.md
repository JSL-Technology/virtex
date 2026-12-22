# ADR-0003 · Monolito modular preparado para extraer servicios

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [ADR-0008](0008-ddd-hexagonal-y-propiedad-de-datos.md), [ADR-0009](0009-integracion-interna-y-outbox.md), [03](../03-dominios-y-contextos.md)

## Contexto

Los microservicios desde el primer día multiplican la operación (despliegues, redes, datos
distribuidos, fallos parciales) antes de que haya carga que lo justifique. Un monolito sin
fronteras, en cambio, no se puede dividir nunca.

## Decisión

Un **monolito modular de verdad**: un despliegue, varios procesos de la misma imagen (API y workers),
y módulos con propiedad de datos, interfaz pública y dependencias explícitas y verificadas. Ningún
microservicio por ahora; la extracción de un módulo se decide con un ADR cuando haya una necesidad
medida, y el módulo cumple antes los requisitos de [03 §6](../03-dominios-y-contextos.md).

## Consecuencias

- Las transacciones locales siguen siendo posibles donde la integridad las exige.
- Las fronteras tienen que vigilarse con herramientas, no con disciplina: un monolito modular se
  degrada en silencio si nadie mide.
- La extracción futura será una evolución controlada, no una reescritura; tampoco será automática.

## Estado en el código

77 carpetas de dominio asignadas a 22 contextos en `tools/verify/module-boundaries.config.mjs` (ADR-0039),
con un grafo de dependencias permitidas acíclico y contratos en `contracts/`.

## Cómo se verifica

`verify:boundaries` en CI: trinquete sobre la línea base (sus cifras, en [03 §5](../03-dominios-y-contextos.md))
y, desde la fase 1, metas por fase y regla.
