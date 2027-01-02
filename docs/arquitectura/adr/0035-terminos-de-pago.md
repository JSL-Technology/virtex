# ADR-0035 · Los términos de pago son un maestro, y cada documento guarda su calendario

**Estado:** Aceptada · 2026-12-09
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0032](0032-numeracion-documental-unica.md), [ADR-0034](0034-vocabulario-de-permisos.md), [03](../03-dominios-y-contextos.md), [11](../11-datos-analitica-e-ia.md), hallazgo ARQ-11 de la auditoría arquitectónica de 2026-12-09

## Contexto

Un término de pago no tenía dónde vivir.

| Problema | Evidencia (antes del cambio) | Consecuencia |
|---|---|---|
| El término de un cliente eran dos datos que se contradecían | `customers."paymentTerms"` (texto libre) y `customers.payment_term_days` | «Neto 45» junto a 30 días. Nadie sabía cuál mandaba |
| Tres valores por defecto distintos | `organization_settings.default_payment_term_days`; una cotización convertida en factura enviaba hoy + 30; la factura caía a 0; la factura de proveedor ignoraba el valor de la empresa | La misma venta vencía en fechas distintas según el camino por el que se emitiera |
| El formulario de compras siempre enviaba «hoy» | `features/accounts-payable/form/form.page.ts`: `dueDate: [today]` y el envío sin condición | El término del proveedor nunca llegaba a aplicarse desde la pantalla |
| No se podía expresar un pago en cuotas | Un número de días por cliente | «50 % a 30 días y 50 % a 60» no se podía registrar, ni un descuento por pronto pago |
| La pantalla «Términos de pago» no tenía nada detrás | Su propio código decía que contaba los textos de los clientes | Era una lista de solo lectura |
| La moneda del proveedor era texto | `suppliers.currency_code` sin clave foránea | Se aceptaba `usd` o una moneda que no existe, y fallaba después al convertir |

## Decisión

1. **Un maestro en Finanzas** (`apps/backend/api/src/app/payment-terms`, contexto `finanzas`):
   - `payment_terms`: código, nombre en el idioma de los libros y sus traducciones, descuento por
     pronto pago opcional, activo y un solo predeterminado por empresa.
   - `payment_term_installments`: porcentaje y días de cada cuota.
   - Un trigger diferido exige lo que un CHECK no puede expresar: al menos una cuota, y que sumen
     exactamente 100 %. Las reglas de forma (orden de los días, que el descuento venza antes de la
     primera cuota) son `paymentTermProblem` en `@virtex/shared/types`. La usan la API para
     rechazar y el formulario para avisar, así que el mensaje es el mismo.
2. **Un contrato para todo el que vence:** `PaymentTerms.dueScheduleFor` (`contracts/payment-terms`).
   Lo usan la factura, la cotización convertida, el copiloto y la factura de proveedor. La
   precedencia es una sola:

   | # | Fuente | Regla |
   |---|---|---|
   | 1 | Término elegido en el documento | Si además trae fecha, debe ser la que da el término |
   | 2 | Fecha escrita a mano | Una sola cuota en esa fecha; nunca antes de la emisión |
   | 3 | Término del cliente o proveedor | Si está retirado, se salta |
   | 4 | Predeterminado de la empresa | Sin ninguno, vence el día de emisión |

3. **El documento guarda su calendario.** `invoices` y `vendor_bills` guardan:
   - `payment_term_id`;
   - `payment_schedule`, las cuotas con fecha, porcentaje e importe;
   - `early_payment_discount`.

   Editar el término después no mueve las fechas de un documento emitido. `dueDate` es la última
   cuota. En una factura, la base del calendario es lo que paga el cliente: el total menos las
   retenciones.
4. **Todo lo que lee vencimientos lee cuotas.** Lo comparten `shared/statements/open-installments`:
   - antigüedad de cobros y de pagos;
   - cobranza;
   - agenda del resumen;
   - aviso de facturas vencidas;
   - PDF;
   - plan de caja (IA).

   Un pago salda primero la cuota más antigua, y lo vencido se mide desde la primera cuota impaga.
   El contrato de lectura del motor de IA añade dos vistas,
   `ai_src_open_receivable_installments` y `ai_src_open_payable_installments`.
5. **Migración sin adivinar** (`1790140400000-PaymentTerms`):
   - Cada empresa recibe los términos estándar (`NET00`, `NET15`, `NET30`, `NET60`), más uno por
     cada número de días que usaba.
   - Cada cliente y proveedor apunta al término de sus días. El valor por defecto de la empresa
     pasa a ser el término predeterminado.
   - Toda frase que sus días no explican se escribe en `payment_term_migration_exceptions`, y la
     pantalla la muestra para revisarla.
   - Las columnas de días y el texto se conservaron, iguales a los términos por disparador, para la
     versión anterior. Las retira `1790202700000-PaymentTermsOnlyOnTheTerms`, con sus disparadores y
     las funciones con las reglas que aplicaban.
   - `suppliers.currency_code` pasa a tener clave foránea a `currency(code)`.
   - Los roles que podían abrir la pantalla (`treasury:view`) y el contador del sistema reciben
     `payment_terms:view`. Nadie recibe `payment_terms:manage`, porque la pantalla anterior no
     cambiaba nada.
6. **Cada dueño siembra lo suyo.** Una empresa nueva recibe los términos estándar desde
   `PaymentTermsProvisioning` (`payment-terms/provisioning/`), un paso de `FISCAL_PACKAGE`
   (orden 400, después de los libros) del registro de provisión (ADR-0037). Corre en la misma
   transacción que crea la empresa: o la empresa tiene sus términos, o no se crea. El seed de
   plataforma no escribe tablas de Finanzas, y Contabilidad no puede depender de Finanzas.

   Antes los sembraba un oyente de `organization.created`. El alta emitía ese evento con su
   transacción todavía abierta, así que el oyente, en otra conexión, no veía la empresa y
   terminaba sin sembrar nada ni avisar. Una empresa dada de alta quedaba sin términos:
   `verify:public-api` lo encontró al crear un cliente a 15 días
   (`payment_terms.days_without_term`), con `payment_terms` vacío para esa empresa. El evento y
   sus dos oyentes se eliminaron; los libros ya los creaba `BookkeepingProvisioning` en la misma
   transacción.

## Alternativa descartada: conservar los días y añadir el texto estructurado

Con un número de días más una tabla opcional de cuotas habría dos fuentes otra vez, y cada lector
tendría que decidir cuál manda, que es justo el fallo que se corrige. El maestro reemplaza las dos.

## Consecuencias

- Una venta a crédito en cuotas, con descuento por pronto pago, se registra y se cobra cuota a
  cuota. La antigüedad y los avisos la ven vencida desde la primera cuota impaga.
- Una frase libre que no se entendió no se pierde: queda en la lista de revisión con el término
  asignado o sin él.
- La importación de clientes acepta `condicion_pago` (código) y `dias_credito`. Si se contradicen
  rechaza la fila en lugar de elegir uno.
- El consumidor final sigue el término predeterminado de la empresa, que al nacer es «Contado».

## Estado en el código

Hecho en la rama de la auditoría:
- maestro, contrato y migración;
- formularios de cliente, proveedor, factura y factura de proveedor;
- PDF;
- lecturas por cuota;
- vistas del motor de IA.

## Cómo se verifica

| Spec | Qué cubre |
|---|---|
| `payment-terms/payment-terms.service.spec.ts` | Maestro y precedencia del contrato, contra la base |
| `payment-terms/provisioning/payment-terms.provisioning.spec.ts` | Siembra idempotente en el idioma de los libros, dentro de la transacción que crea la empresa, aún sin confirmar |
| `database/payment-terms.migration.spec.ts` | Normalización, excepciones, roles y moneda, ida y vuelta dentro de una transacción que se revierte |
| `shared/statements/open-installments.spec.ts` | Cuotas abiertas y reparto al céntimo |
| `notifications/overdue-invoices.notifier.spec.ts` | Avisos de facturas vencidas |
| `accounts-payable.spec.ts` | Factura de proveedor |
| `features/invoices/new/new.spec.ts` | Formulario de factura |
| `features/accounts-payable/form/form.page.spec.ts` | Formulario de factura de proveedor |
| `features/masters/payment-terms/payment-terms.page.spec.ts` | Pantalla del maestro |
| `shared/components/payment-term-select` | Selector de término |
