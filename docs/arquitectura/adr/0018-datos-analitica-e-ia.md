# ADR-0018 · Plataforma de datos separada y límites de la IA

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [11](../11-datos-analitica-e-ia.md), [ADR-0004](0004-datos-postgresql.md)

## Contexto

Las consultas analíticas pesadas sobre las tablas transaccionales degradan las operaciones críticas;
una IA que actúa sin control sobre el dinero o los impuestos es un riesgo inaceptable.

## Decisión

1. Una plataforma de datos independiente (captura de cambios, transformación, calidad, linaje y
   control de acceso), con el mismo aislamiento por empresa que la transaccional.
2. Los informes operativos usan réplicas de lectura; la analítica pesada, el almacén.
3. La IA asiste y recomienda. No modifica asientos, no aprueba pagos ni ejecuta operaciones críticas
   sin las autorizaciones correspondientes; cada propuesta es un documento que una persona acepta o
   rechaza, con su procedencia y su auditoría.

## Consecuencias

La primera versión de Retail sirve su analítica con informes operativos; el almacén entra cuando el
volumen lo justifique, con este diseño.

## Estado en el código

Vista materializada analítica, `analytical-reporting`, `bi`, `dashboard`; motor de IA con rol propio,
propuestas revisables (`proposed_audit_adjustments`) y presupuesto de IA por empresa.

## Cómo se verifica

Ninguna consulta analítica registrada contra la base primaria en producción; toda acción de IA que
cambia datos tiene un aprobador humano en su rastro.
