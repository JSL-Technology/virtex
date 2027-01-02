# ADR-0033 · Un solo motor fiscal y una sola aritmética de dinero para ventas, compras y caja

**Estado:** Aceptada · 2026-12-09
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0032](0032-numeracion-documental-unica.md), [03](../03-dominios-y-contextos.md), hallazgo ARQ-05 de la auditoría arquitectónica de 2026-12-09

## Contexto

Los impuestos se calculaban de cuatro maneras distintas:

| Dónde | Cómo | Problema |
|---|---|---|
| Facturas y cotizaciones | `computeDocument` en el antiguo `sales-tax.engine` de Ventas (`git show 2815efe7^:apps/backend/api/src/app/invoices/sales-tax.engine.ts`; hoy `taxes/contracts/tax-engine.ts`): redondeo por línea a los decimales de la moneda; tasas comprobadas contra las vigentes en la fecha del documento | Era el motor, pero vivía dentro de Ventas y nadie más lo usaba |
| Compras (OC, cotizaciones de proveedor, contratos, facturas de proveedor) | `cantidad × precio × tasa`, con la tasa que mandaba la petición | No comprobaba que la tasa estuviera vigente. Redondeaba siempre a dos decimales. La línea no guardaba qué impuesto del catálogo llevaba |
| Caja (servidor) | `roundAmount(subtotal × tasa)` | Siempre a dos decimales. No comprobaba la tasa |
| Caja (cliente) y formularios de compra | `Math.round(x × 100) / 100`, cada uno con su copia | Redondeaba los empates hacia +∞ y siempre a centavos. Una venta en CLP o JPY mostraba un total que el servidor rechazaba con `pos.totals_changed` |

## Decisión

1. **El motor es de Configuración, tras un contrato.** `computeDocument` pasa a
   `taxes/contracts/tax-engine.ts`. El contrato `TaxCalculation` (`contracts/tax-calculation`) lo
   vincula `TaxesModule` y ofrece:
   - `ratesOn`: las tasas vigentes en una fecha, del catálogo de la empresa y de la tabla del país;
   - `computeDocument`: ventas;
   - `computePurchase`: compras;
   - `computeSale`: caja.

   Los módulos dependen del contrato. Por eso la transacción puede cruzarlo sin violar la regla
   `cross-module-transaction`.
2. **Las compras pasan por el mismo motor.** Cada tasa se comprueba contra las vigentes en la fecha
   del documento. Cada línea se redondea a los decimales de su moneda, y los totales son la suma de
   partes ya redondeadas. Una línea puede nombrar su impuesto (`tax_id`):
   - si lo nombra, la tasa es la del catálogo, y se rechaza si no coincide con la que manda la
     petición (`taxes.line_rate_differs_from_tax`), o si el impuesto no está vigente o no es
     porcentual (`taxes.line_tax_not_applicable`);
   - si manda solo la tasa, el motor la vincula al impuesto cuando exactamente uno de los vigentes la
     tiene. Si hay dos con la misma tasa, la línea queda sin vincular: decidir cuál es asunto del
     comprador.

   La tasa 0 (exento o proveedor no registrado) no se rechaza nunca.
3. **Una sola aritmética de dinero, compartida.** `money.ts` (entero de unidades menores, empate
   lejos del cero, exponente de la moneda) y los exponentes ISO 4217 pasan a
   `@virtex/shared/types`. Desde ahí la usan el API, el cliente web y la caja. El API conserva
   `common/money.ts` como reexportación.
4. **La caja calcula con la misma regla y el servidor es la autoridad.** La caja muestra
   `priceRetailLines` en la moneda de la empresa. El servidor vuelve a calcular la venta con
   `TaxCalculation.computeSale`. Una prueba de paridad mantiene iguales los dos resultados en 2 500
   tickets y cinco monedas.
5. **Los formularios de compra no suman por su cuenta.** La orden de compra muestra lo que devuelve
   `POST procurement/orders/preview`. La factura de proveedor rellena desde la orden el impuesto que
   calcula `POST accounts-payable/preview`. Su impuesto sigue siendo el que imprimió el proveedor,
   porque es el documento fiscal de un tercero. En ambos, los importes se redondean y se muestran
   con los decimales de la moneda.

## Consecuencias

- Una OC con una tasa que no está vigente en su fecha se rechaza. Antes se guardaba.
- La migración `1790140200000-PurchaseLineTaxes` añade `tax_id` a las cuatro tablas de líneas de
  compra. Vincula solo lo inequívoco: una tasa que corresponde a exactamente un impuesto porcentual
  de la empresa. La vista `purchase_tax_rate_exceptions` (`security_invoker`) lista lo que queda sin
  vincular, para revisarlo.
- Una venta de caja con una tasa que no está vigente hoy se rechaza, igual que una factura.
- Las pruebas que montan servicios a mano usan el motor real: `taxCalculationFor()` con base de datos
  y `taxCalculationAt(tasas)` sin ella, ambos en `taxes/contracts/tax-calculation.testing.ts`. No se
  usan dobles que acepten cualquier tasa.

## Estado en el código

- `libs/shared/types/src/lib/money/`: `money.ts`, `currencies.ts` (exponentes),
  `retail-pricing.ts`.
- `libs/shared/types/src/lib/contracts/purchase-tax.contract.ts`: la forma de la vista previa de
  compras, común al API y al cliente.
- `apps/backend/api/src/app/contracts/tax-calculation/`: el contrato y el DTO de la vista previa.
- `apps/backend/api/src/app/taxes/`: `contracts/tax-engine.ts`, `tax-calculation.service.ts`.
- `apps/pos/src/app/domain/{money,cart,payment}.ts`: la caja, sobre la aritmética compartida.

## Cómo se verifica

- `taxes/tax-calculation.service.spec.ts`. Cubre: tasa derivada del impuesto, desacuerdo, vigencia,
  fijo frente a porcentual, tasa suelta no vigente, vinculación única o ambigua, redondeo por línea
  y JPY. Tiene tres contrapruebas.
- `taxes/contracts/retail-pricing.parity.spec.ts`: la caja frente al motor.
- `libs/shared/types/src/lib/money/money.spec.ts`: la aritmética.
- `verify:boot`: el grafo de módulos resuelve el contrato en Compras, Cuentas por pagar y Caja, con
  su contraprueba.
