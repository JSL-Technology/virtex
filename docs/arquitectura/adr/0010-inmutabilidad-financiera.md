# ADR-0010 · Los registros financieros contabilizados son inmutables

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [02](../02-tenencia-y-datos.md), [05 §3](../05-seguridad-y-cumplimiento.md)

## Contexto

La integridad contable y la consistencia del inventario tienen prioridad sobre la comodidad del
desarrollo. Una corrección que reescribe un registro contabilizado destruye la pista de auditoría.

## Decisión

1. Un registro financiero contabilizado no se modifica ni se borra. Se corrige con un **reverso** que
   lo cancela por sus propias cifras, o con un **ajuste** que deja la diferencia a la vista, ambos
   auditados y enlazados al original.
2. La garantía la da la base de datos, no solo el servicio: disparadores que rechazan la modificación
   y el borrado y permisos que no los conceden al rol de la aplicación.
3. Los documentos del subledger que se contabilizan (facturas emitidas, cobros, pagos, movimientos de
   inventario, cargos de depreciación) siguen la misma regla.

## Consecuencias

Cada capacidad que necesita «deshacer» se diseña como un documento de reverso. Un reverso nunca
convierte dos veces una cifra en moneda extranjera (la reversión de asientos con moneda en el
encabezado se corrigió en `67b0f044`).

## Estado en el código

Disparadores `trg_journal_entries_immutable`, `trg_journal_entries_no_delete`,
`trg_journal_entry_lines_immutable`, `trg_journal_entry_lines_no_delete`,
`trg_journal_entry_lines_no_insert_posted` y `trg_journal_entry_valuations_immutable`; `audit_logs` y
los cargos del libro fiscal y las corridas de depreciación solo admiten inserción para `virtex_app`.

## Cómo se verifica

Pruebas de integración que intentan modificar y borrar registros contabilizados como `virtex_app`; en
la fase 1, la extensión de los disparadores a los documentos del subledger con su prueba.
