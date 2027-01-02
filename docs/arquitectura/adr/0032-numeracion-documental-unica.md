# ADR-0032 · Una sola numeración documental: series de plataforma, en la transacción del documento

**Estado:** Aceptada · 2026-12-09
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0005](0005-modelo-de-tenencia.md), [03](../03-dominios-y-contextos.md), [02](../02-tenencia-y-datos.md), hallazgo ARQ-04 de la auditoría arquitectónica de 2026-12-09

## Contexto

Los documentos se numeraban por dos mecanismos:

| Mecanismo | Tabla | Quién lo usaba | Configurable |
|---|---|---|---|
| `DocumentSequencesService` | `document_sequences` | Facturas, cotizaciones, notas de crédito y débito | Prefijo y próximo número, en Ajustes |
| `allocateDocumentNumber` | `journal_entry_sequences` | Asientos y otros doce documentos (OC, requisiciones, RFQ, contratos, recepciones, devoluciones, pagos y notas de débito a proveedor, ajustes y transferencias de inventario, activos fijos, recibos de cobro) | No: prefijo y formato fijos en código |

El segundo escribía en una tabla del libro diario desde módulos que no son sus dueños: cada documento
tomaba un uuid «de diario» reservado (`00000000-0000-4000-8000-0000000000NN`). Además, Ajustes
mostraba series que no tenían efecto (`VENDOR_BILL`, `JOURNAL_ENTRY`) y no mostraba las que sí lo
tenían. Una empresa no podía poner su prefijo a sus órdenes de compra.

## Decisión

1. **Un único servicio de series, de plataforma** (`shared/number-series`). Tiene dos tablas propias:
   - `number_series`: tipo de documento, ámbito, prefijo, formato y reinicio;
   - `number_series_counters`: el último número entregado, por periodo.

   Todo documento se numera por él. Las series fiscales autorizadas (rangos de NCF, CAI…) siguen en
   `einvoicing`, como capa encima.
2. **El número se toma en la transacción del documento.** Lo hace un `INSERT … ON CONFLICT … DO
   UPDATE … RETURNING` sobre el contador. Si el documento se confirma, el número queda gastado; si se
   revierte, vuelve a la serie. No se usa un `SEQUENCE` de Postgres porque no es transaccional y
   dejaría huecos, que la DGII (libro diario), el `NumUnIdenPol` del SAT y las normas de Colombia,
   Perú y Ecuador leen como documentos borrados.
3. **Los módulos dependen de un contrato, no de la clase.** `DocumentNumbering` vive en
   `contracts/document-numbering` y lo vincula `NumberSeriesModule`. La transacción cruza ese
   contrato a propósito: la regla `cross-module-transaction` de `verify:boundaries` prohíbe alcanzar
   la clase de otro módulo, y un contrato tipado en `contracts/` es la forma acotada y sancionada de
   compartirla. La fecha de la empresa se obtiene igual, por `OrganizationClock`, sin que la
   plataforma dependa de Identidad.
4. **El formato es configurable y se valida.** Admite los tokens `{prefix}`, `{year}` y
   `{number:N}`. Siempre debe incluir el número. Una serie que se reinicia cada año debe incluir
   además el año, porque sin él repetiría los números del año anterior. El próximo número solo
   avanza: un número menor puede estar ya en un documento emitido. Cada cambio queda en el rastro
   financiero.
5. **Cada documento conserva su formato.** Los valores por defecto reproducen el de antes:
   - ventas: `{prefix}{number:8}` sin reinicio, con prefijo en el idioma de los libros;
   - lo demás: `{prefix}-{year}-{number:6}` con reinicio anual;
   - asientos: una serie por diario, con el código del diario como prefijo.

   Las series de ventas fallan cerradas si la empresa no las tiene: no se inventa un prefijo en un
   idioma que no es el de sus libros.

## Consecuencias

- El libro diario vuelve a ser dueño exclusivo de su tabla, y desaparecen los uuid de diario
  reservados.
- Ajustes › Secuencias muestra todas las series que existen, también una por diario, y ninguna que
  no tenga efecto.
- La migración `1790140100000-NumberSeries` copia cada contador bajo un bloqueo exclusivo. Se niega
  a terminar si un solo contador no llega exacto: hay una aserción y una contraprueba. Los contadores
  de las tablas viejas que nunca se leían (`VENDOR_BILL`, `JOURNAL_ENTRY` de `document_sequences`) no
  se copian.
- `virtex_app` no puede borrar series ni contadores, porque eso reiniciaría una numeración. Al
  eliminar una empresa, sus series se van con ella por la cascada.
- Las tablas viejas convivieron como vistas sobre los mismos contadores mientras existió una versión
  anterior que numeraba con ellas. Esa versión (`de0f62de`) nunca se publicó, y
  `NumberingOnlyOnTheSeries1790202500000` retira las vistas, sus disparadores y la segunda clave de
  los contadores. Desde entonces la serie es el único camino a un número.
- Cambiar una serie y numerar toman los bloqueos en el mismo orden (F-18). Primero va la serie, con
  `FOR NO KEY UPDATE`, que no choca con el `FOR KEY SHARE` que un contador toma por su clave. Luego va
  el contador, que se abre si falta y después se bloquea. Ninguno espera al otro.
- Al extraer un módulo, se lleva una implementación de `DocumentNumbering` sobre sus propias tablas,
  y sus llamadores no cambian.

## Estado en el código

- `libs/shared/types/src/lib/contracts/number-series.contract.ts`: tipos, `formatSeriesNumber` e
  `isValidSeriesPattern`, compartidos por el API y el cliente. La vista previa de Ajustes es
  exactamente lo que se emitirá.
- `apps/backend/api/src/app/shared/number-series/`: entidades, servicio, registro de valores por
  defecto, controlador (`GET /number-series`, `PATCH /number-series/:id`) y `numberSeriesFor` para
  las pruebas.
- `apps/backend/api/src/app/contracts/document-numbering/` y `contracts/organization-clock/`: los
  dos contratos.
- `apps/core/client-web/src/app/features/settings/operations/sequences/`: la página de Ajustes.

## Cómo se verifica

- `shared/number-series/number-series.service.spec.ts`: formatos heredados, sin huecos tras un
  rollback, sin repetidos bajo concurrencia, aislamiento por empresa, solo avanzar y validación del
  formato. Las contrapruebas (leer y luego escribir, quitar la regla de no retroceder, olvidar
  `{year}`) hacen fallar cada una su prueba. Una prueba determinista cambia el siguiente número
  mientras se numera el primer documento del año, con los bloqueos en el orden que producía el
  interbloqueo (F-18).
- `shared/number-series/numbering-only-on-the-series.migration.spec.ts`: la contracción conserva
  cada contador, y su down devuelve a cada uno la clave que tenía.
- `verify:boundaries`: los consumidores no suman `cross-module-transaction` ni dependencias de
  plataforma hacia Identidad.
- Evidencia de la migración, el aislamiento (RLS y privilegios) y la emisión en vivo:
  `qa-audit/verificacion/ARQ-04-*.txt`.
