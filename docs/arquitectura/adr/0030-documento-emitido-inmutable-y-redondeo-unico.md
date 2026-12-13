# ADR-0030 · El documento emitido es una instantánea inmutable, y los importes se redondean con una sola regla

**Estado:** Aceptada · 2026-12-13
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** `LedgerInvariants1789000000000`, `FiscalRecordRetention1790080000000`, `IssuedInvoiceSnapshotImmutable1790131200000`, `PosDocumentsSnapshotImmutable1790131300000`, `common/money.ts`, `tools/verify/money-rounding.mjs`, auditoría [2026-12-13](../../auditorias/2026-12-13-auditoria-independiente-preparacion-facturacion-RD/INFORME.md) (I-01) y misión de ingeniería (A-01, A-02)

## Contexto

Una factura emitida es la fuente de otros cinco artefactos:
- su e-CF firmado y transmitido;
- su representación impresa y el QR;
- su asiento contable;
- su cuenta por cobrar;
- las líneas de los reportes 606, 607 e IT-1.

Todos citan sus importes. La auditoría del 13-dic-2026 encontró dos maneras en que dejaban de coincidir.

1. **Un mismo importe se calculaba dos veces con reglas distintas (I-01).** El motor de facturación redondeaba el ITBIS por línea y el constructor del XML por grupo de tasa. Ya está corregido: el e-CF declara lo que la venta registró, y el adaptador se niega a firmar un documento que no lo haga.
2. **Lo que garantizaba la fidelidad era solo una regla de aplicación (A-02).** «Solo se edita un borrador» se cumplía en `InvoicesService` y en ningún otro sitio. El libro mayor, en cambio, es inmutable desde 2026-10 dentro de la base de datos. Cualquier otro camino podía cambiar el importe de una factura cuyo e-CF ya estaba firmado: otro servicio, un script, una consola o una migración.

A eso se suma un problema de redondeo (A-01). El redondeo exacto de `common/money` (mitad lejos de cero sobre el decimal de quince cifras significativas) convivía con 44 copias de `Math.round(x * 100) / 100` o variantes. Estaban, entre otros sitios, en:
- los formatos 606/607;
- los registros fiscales de nómina;
- el inventario;
- las compras;
- el PDF;
- el total en moneda base de las cotizaciones.

Esas copias redondean 1,005 a 1,00, porque el doble almacenado es 1,00499…, y rompen los empates hacia +∞. Por eso un reporte fiscal podía no sumar lo mismo que el mayor del que se deriva.

## Decisión

### 1. El documento emitido se congela en la base de datos

Una vez confirmada la transacción que sacó la factura de borrador, ningún `UPDATE`, `INSERT` ni `DELETE`, venga de donde venga, puede cambiar estos datos:
- su contenido económico: importes, totales, moneda, tasa de cambio, determinación de impuestos, retenciones, fecha de emisión, tipo, contraprestación, sucursal, numeración interna y documento que modifica;
- sus líneas: no se pueden añadir ni quitar, y no puede cambiar nada de lo que cobraron;
- su estado, que no puede volver a borrador.

Esto lo hace cumplir un trigger (`trg_invoices_snapshot_immutable` y `trg_invoice_lines_snapshot_immutable`), al modo de `LedgerInvariants`.

Sigue siendo escribible lo que es vida del documento y no su contenido:
- cobros y saldo;
- notas de crédito acreditadas y cantidades acreditadas;
- costo de venta y sus asientos;
- anulación y cancelación;
- notas;
- el número fiscal, el tipo y la identificación del comprador que reemplaza una reemisión tras un rechazo de la DGII (los importes no cambian ahí).

**Por qué un identificador de transacción y no solo el estado.** La transacción que emite escribe las líneas y los totales mientras confirma el documento, y una nota de crédito se inserta ya emitida junto con sus líneas. La base registra qué transacción selló el documento (`sealed_by_transaction`, `pg_current_xact_id()`, el mismo dentro de un savepoint) y le deja terminar. Toda transacción posterior lo encuentra congelado. Los documentos anteriores a la migración no tienen sello y quedan congelados desde el primer momento, sin relleno ni ventana.

**La excepción deliberada** es la que ya definió `FiscalRecordRetention`: `SET LOCAL virtex.fiscal_retention_override = 'on'`. Sirve para una corrección ordenada por la autoridad, una restauración o la limpieza de una prueba. Es un solo interruptor para toda excepción al registro fiscal, y queda visible en el registro de sentencias.

### 2. Una sola regla de redondeo, comprobada en CI

Todo importe y toda cantidad se redondean con `common/money`:
- `roundAmount(x, escala)`;
- `roundToCurrency`;
- `toCents`;
- `sumAmounts`;
- `convertToCurrency`.

`verify:money-rounding` rechaza en CI cualquier `Math.round` con forma de redondeo decimal fuera de ese módulo. Las excepciones que no son importes (puntuaciones, probabilidades, porcentajes de pantalla, megabytes, segundos) figuran en el propio verificador, cada una con su razón, y una excepción que deja de corresponder a código también falla.

Los paquetes de mercado delegan en `common/money` en lugar de copiarlo. `common` es plataforma, como `markets`, y §2.4 de [ARQUITECTURA_MERCADOS](../../ARQUITECTURA_MERCADOS.md) solo prohíbe depender de módulos de negocio.

Las comparaciones entre importes ya redondeados se hacen en centavos enteros. Toda tolerancia es explícita, en centavos, y está justificada donde se declara:
- e-CF frente a la venta: 0;
- pagos frente al total en la moneda del documento: 0;
- ITBIS de una línea frente a base × tasa: 1, por el residuo de la última devolución parcial.

## Alternativas descartadas

- **Aritmética decimal arbitraria (`decimal.js` o similar) en todo el backend.** Las columnas ya son `numeric`, y `common/money` ya calcula el redondeo sobre enteros exactos (`BigInt`). Los importes del producto caben con holgura en las quince cifras significativas que garantiza un doble, y `requireFiniteAmount` lo comprueba. Una dependencia nueva y una migración de cada firma de función no corrigen ningún error medido. Lo que sí había, redondeos fuera del módulo, lo corrige el punto 2.
- **Tabla aparte de instantáneas (`invoice_snapshots`) con los importes en JSON.** Duplicaría la fuente de verdad. La fila emitida ya es la instantánea; lo que le faltaba era que nadie pudiera reescribirla.
- **Congelar por estado, sin identificador de transacción.** Impide emitir y crear notas de crédito, como se explica arriba.

## Consecuencias

- Corregir una factura emitida exige una nota de crédito o de débito, que es lo que exige la ley.
- Las pruebas que crean documentos emitidos a mano deben escribir el documento y sus líneas en una sola transacción, como hace la aplicación. Se ajustaron los fixtures que no lo hacían.
- El mensaje del trigger está en español, como los de `LedgerInvariants`. Llega al usuario solo si un camino de la aplicación intenta lo prohibido, lo que en sí es un defecto.
- **Caja (POS) incluida.** `pos_sales` y `pos_sale_returns` guardan sus líneas en JSON dentro de la misma fila y no tienen borrador: se sellan al insertarse (`PosDocumentsSnapshotImmutable1790131300000`). Quedan congelados lo cobrado (líneas, pagos, subtotal, impuesto, total, efectivo entregado y cambio) y su contexto (organización, sucursal, terminal, turno, fecha). Siguen cambiando el estado `CANCELLED` y sus motivos, la marca de rechazo fiscal y la de sincronización fuera de línea. Una venta cobrada se corrige con una devolución, como una factura con una nota.
