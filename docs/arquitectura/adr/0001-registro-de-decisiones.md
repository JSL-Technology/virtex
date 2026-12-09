# ADR-0001 · Registro de decisiones de arquitectura

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [README del plan](../README.md)

## Contexto

VIRTEX es una plataforma con muchos módulos, países y productos. Sin un registro, las decisiones se
pierden en conversaciones y cada equipo las rehace a su manera; la auditoría 2026-11-07 encontró la
consecuencia más de una vez (dos fuentes de verdad para una misma regla, fronteras erosionadas).

## Decisión

1. Toda decisión que cambia la arquitectura —stack, fronteras, datos, seguridad, infraestructura,
   integración, localización— se registra como ADR en `docs/arquitectura/adr/`.
2. Un ADR tiene estado (Propuesta, Aceptada, Reemplazada, Obsoleta), contexto, decisión,
   consecuencias, el estado en el código y cómo se verifica.
3. Un ADR aceptado no se edita en su decisión: se reemplaza con otro.
4. El cambio de código que aplica un ADR actualiza en el mismo commit el capítulo del plan que
   describe el estado actual.
5. Las desviaciones se proponen como ADR antes de implementarse, no después.

## Consecuencias

La arquitectura deja de depender de la memoria de las personas. Cuesta escribir un documento corto
por decisión; ahorra rehacer decisiones y discutirlas dos veces.

## Estado en el código

Los ADR 0002 a 0019 recogen la línea base del 29-11-2026.

## Cómo se verifica

`verify:architecture-docs`: cada ADR del directorio está en el registro con título y estado
válidos, y todos los enlaces del plan resuelven.
