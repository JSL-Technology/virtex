# 01. Hallazgos

Rutas: `api/` es `apps/backend/api/src/app/`, `web/` es `apps/core/client-web/src/app/` y `caja/` es `apps/pos/src/app/`.

Cada hallazgo dice **dónde** están las copias, la **prueba**, el **daño**, qué queda como **única fuente**, la **corrección** y el **control** que impide que vuelva.

**Clase**
- **Contradicción**: las copias ya dicen cosas distintas.
- **Copia**: hoy coinciden, y nada obliga a que sigan coincidiendo.
- **Sobrante**: una de las copias no la usa nadie, pero está ahí para confundir.

**Gravedad**
- **Alta**: la persona ve un dato falso, o se rompe una regla de dinero o de seguridad.
- **Media**: el próximo cambio la vuelve Alta.
- **Baja**: solo cuesta mantenimiento.

---

## Plano 1. Lo que el servidor manda y lo que el cliente cree que manda

### FU-01 · Alta · Contradicción — Cada respuesta se declara dos veces, a mano

**Dónde.** 188 nombres de tipo están declarados en más de un archivo, casi siempre uno en la API y otro en el cliente; 44 tienen miembros distintos. De 836 llamadas del cliente web comparadas con el método que las atiende, 288 no dicen lo mismo; en la caja, 8 de 29 (`herramientas/contratos.mjs`).

**Prueba, en pantalla.** Una línea de nómina es de una de cuatro clases en el servidor (`api/payroll/entities/payslip-line.entity.ts:9`) y el cliente la tipa con las tres de otra cosa, el concepto (`web/features/payroll/data/payroll.service.ts:11`). El detalle compone el nombre con ese valor (`web/features/payroll/runs/detail/detail.page.html:240`), y AFP, SFS e ISR salen sin nombre:

![Las deducciones de la nómina enseñan la clave en vez del nombre](capturas/fuv-nomina-deduccion-sin-nombre.png)

La puerta de claves compuestas no lo vio porque también tenía su copia: `libs/shared/locales/src/composed-keys.json:739` dice que esa familia sale de `ConceptType`, no de `PayslipLineKind`.

**Otras contradicciones vivas**

| Dato | Servidor | Copia que se quedó atrás |
|---|---|---|
| Estado de la propuesta del copiloto | `api/ai/entities/ai-pending-action.entity.ts:5` | `web/features/ai/copilot/copilot-api.service.ts:17` no conoce `COMMITTING` |
| Estado del envío fiscal | `api/einvoicing/entities/fiscal-submission.entity.ts:43` | `web/features/settings/data/fiscal-settings.service.ts:344` no conoce `NOT_CONFIGURED`, `UNKNOWN` ni `WITHDRAWN` |
| Categoría de anomalía | `api/ai/dto/ai-queries.dto.ts:79` | `web/features/ai/data/ai.service.ts:189` no conoce `security` |
| Documento recibido | `api/accounts-payable/received-bills.service.ts:26` | `web/core/services/accounts-payable.ts:538` |

Además, 85 listas cerradas solo las declara el cliente: el servidor las tipa `string`, así que nadie puede comprobarlas.

**Única fuente.** Un contrato en `libs/shared/types/src/lib/contracts/`, que importan la API, la web y la caja. El patrón ya existe (`remedy`, `till`, `auth-user`, `audited-records`). Se descarta generar desde OpenAPI: la mayoría de las respuestas son interfaces sin decorar y habría que escribirlas otra vez, ahora como decoradores.

**Corrección.** Primero las listas cerradas que ya difieren, luego las formas que difieren, y después el resto módulo a módulo.

**Control.** `verify:wire-contracts`: compara cada llamada con la respuesta real del método que la atiende. Una contradicción no pasa; los tipos declarados dos veces solo pueden bajar.

### FU-02 · Alta · Contradicción — El cliente web compila con reglas más flojas que el resto

**Dónde.** `apps/core/client-web/tsconfig.json:16` dice `strict: false`; `tsconfig.base.json:18` y `apps/pos/tsconfig.json:13` dicen `strict: true`.

**Prueba.** 58 campos que el servidor puede mandar vacíos y 84 que puede no mandar están tipados en el cliente como si siempre vinieran, y el compilador calla. Con `--strict` aparecen solo 26 errores.

**Única fuente.** `tsconfig.base.json`. **Corrección.** Quitar la excepción y resolver los 26. **Control.** El propio compilador, más una regla que no deja que un `tsconfig` afloje la base.

### FU-03 · Media · Copia — Se envía con el tipo de leer

**Dónde.** 45 campos que el servidor rechaza (`forbidNonWhitelisted`) caben en el cuerpo que declara el cliente, porque el método de guardar acepta el mismo tipo que devuelve la consulta. Ejemplos: `web/core/models/customer.model.ts:6` (`isFinalConsumer`), el concepto de nómina (`id`, `code`, `isSystem`), el rol (`descriptionKey`), la empresa (`taxpayerKind`, `countryLocked`).

**Prueba.** El compilador acepta mandarlos y el servidor responde 400. Se miró el producto, el concepto y el cliente: sus formularios hoy no los mandan, o los borran a mano antes de enviar (`web/features/inventory/product-form/product-form.page.ts:645`).

**Única fuente.** El contrato de FU-01 tiene dos formas por recurso, la que se lee y la que se escribe. **Control.** El mismo `verify:wire-contracts`.

### FU-04 · Media · Contradicción — Dos formas de decir «una página»

**Dónde.** `{ items, limit, pages }` en `api/common/pagination.ts:27` y `{ rows, pageSize, hasMore }` en `api/accounts-payable/vendor-debit-notes.service.ts:34`, `api/procurement/goods-receipts.service.ts:23` y las consultas de existencias. En el cliente, cuatro tipos: `web/core/api/page.ts:9`, `web/core/services/accounts-payable.ts:596`, `web/features/inventory/data/stock.service.ts:36`, `web/features/purchasing/data/purchasing.service.ts:228`.

**Daño.** Una lista con páginas no se puede reutilizar entre módulos. El bloque 7 (V-30) tiene que paginar once listas más: con dos sobres serían dos componentes.

**Única fuente.** Un sobre en `@virtex/shared/types`. **Control.** `verify:wire-contracts` rechaza otra forma de página.

### FU-05 · Media · Copia — Permisos y eventos escritos como texto suelto

**Dónde.**
- El cliente web escribe 509 veces, como texto, 138 permisos; la caja, 7 veces 4; la API, 25 veces 17 fuera de su catálogo (`herramientas/permisos.mjs`).
- Los nombres de los avisos en tiempo real son literales en los dos extremos: `api/websockets/events.gateway.ts:192,255` y `api/notifications/notifications.service.ts:127` contra `web/core/services/auth.ts:287` y `web/features/settings/user-management/user-management.page.ts:187`.
- Los sucesos internos mezclan constantes y literales (`approval.request.approved` en tres sitios, `user.registered`, `billing.*`, `saas.limit_*`).

**Prueba.** Hoy los 170 permisos existen: no hay contradicción. Pero un permiso mal escrito compila, y su efecto es un botón que no aparece nunca.

**Única fuente.** El catálogo de permisos y los nombres de los eventos, en `@virtex/shared/types`, con tipo. **Control.** El compilador: un permiso que no existe deja de compilar.

### FU-06 · Media · Contradicción — «Exhaustivo» comprobado contra otra copia

**Dónde.** `api/relationship-map/document-flow.specs.ts:145` traduce los estados de 17 documentos y dice «Exhaustive: see document-flow.specs.spec.ts». La prueba (`document-flow.specs.spec.ts:63`) compara con una lista escrita a mano, no con los enumerados.

**Prueba.** Faltan `ON_HOLD` de la factura de proveedor (`api/accounts-payable/entities/vendor-bill.entity.ts:21`, que sí se usa: `accounts-payable.service.ts:855`), `CLOSED` de la orden de compra, y `UNKNOWN` y `WITHDRAWN` del envío fiscal. El mapa los pinta «desconocido» (`document-flow.specs.ts:554`).

**Única fuente.** El enumerado de cada documento. **Corrección.** Tipar el mapa con `Record<Enumerado, …>`: el que falte no compila, y la lista de la prueba se borra.

---

## Plano 2. Reglas de negocio escritas más de una vez

### FU-07 · Alta · Contradicción — «Vencido» y «por cobrar» se calculan de ocho maneras

**Dónde.** `api/dashboard/headline-figures.service.ts:43`, `api/dashboard/dashboard-charts.service.ts:138` y `:303`, `api/notifications/overdue-invoices.notifier.ts:56`, `api/collections/collections.service.ts:107` y `:493`, `api/customers/customer-payments.service.ts:722`, `api/datasheets/services/datasheet-variables.service.ts:480`, `api/overview/upcoming-events.service.ts:26`, `api/invoices/inbox/sales-inbox.provider.ts:65`, `api/collections/automatic-reminders.service.ts:94`, `api/invoices/invoices.controller.ts:385`.

| | Notas de débito | Exige saldo > 0 | A moneda de la empresa | «Hoy» |
|---|---|---|---|---|
| Panel | sí | no | saldo × tasa | el de la empresa |
| Aviso diario | **no** | sí | proporción del total | el de la empresa |
| Cobranza | sí | sí | tasa del documento | el de la empresa |
| Antigüedad | sí | **no** | **tasa de cierre** | fecha pedida |
| Texto del correo de la factura | sí | sí | — | **el reloj del servidor** |

**Prueba.** Los mismos datos, con las dos primeras definiciones (`herramientas/vencido.sql`, base de pruebas):

| Empresa de prueba | Panel | Aviso |
|---|---|---|
| `8536da87…` | 12 documentos, 18,123.69 | 7 documentos, 17,067.89 |
| `dfa54100…` | 2 documentos, 175.00 | 1 documento, 150.00 |

**Daño.** La persona recibe «tienes 7 facturas vencidas», abre el panel y lee 12. La nota de débito es deuda del cliente y el aviso la calla.

**Lo mismo, en pagos.** `api/accounts-payable/accounts-payable.service.ts:1940`, `api/accounts-payable/inbox/payables-inbox.provider.ts:65`, `datasheet-variables.service.ts:513`, `upcoming-events.service.ts:38`.

**Única fuente.** Una definición de saldo abierto, de vencido y de importe en la moneda de la empresa, en el módulo dueño del documento, con forma de fragmento SQL y de función (como ya hace el inventario con `LOW_STOCK_SQL`). La valoración a tasa de cierre se queda en el informe de antigüedad, que la necesita para cuadrar con el mayor, pero con su nombre y no como otra versión de lo mismo.

**Control.** Una prueba con un juego de documentos que recorre todos los sitios y exige la misma cifra, y un verificador que no deja escribir la condición fuera de la definición.

### FU-08 · Alta · Contradicción — El medidor de contraseña y la regla no coinciden

**Dónde.** `api/auth/dto/password-policy.ts:3` (que se llama a sí mismo «single source of truth» y pide copiarlo), `web/shared/validators/password.validator.ts:5` y `web/shared/components/password-strength/password-strength.component.ts:74`.

**Prueba.** Con `Contrasena_larga` el medidor da «Fuerte» y los cuatro requisitos cumplidos; al guardar, el mismo formulario la rechaza porque «no cumple los requisitos indicados debajo del campo». El medidor cuenta `_` como símbolo; la regla usa `\W`, que no lo incluye:

![El medidor dice «Fuerte» y el formulario la rechaza](capturas/fuv-contrasena-medidor-y-regla.png)

**La copia que faltaba.** La invitación tenía su propia regla: `api/auth/dto/set-password-from-invitation.dto.ts:13` aceptaba **8 caracteres** donde el resto exige 12. Quien entra por invitación —la mayoría de las personas de una empresa— podía poner una contraseña que el alta, la recuperación y el cambio rechazan. Es de seguridad.

**Daño.** La persona no tiene forma de saber qué corregir. Está en el alta, en la invitación, en la recuperación y en el cambio de contraseña.

**Única fuente.** La política en `libs/shared/util-auth`: los requisitos, como lista con nombre y prueba. La API valida con ella, el validador también y el medidor la pinta. `_` pasa a contar como símbolo, que es lo que dice el texto. **Control.** Una prueba que recorre todos los caracteres imprimibles y exige el mismo veredicto.

### FU-09 · Media · Copia — El ITBIS vive en la base y en el código

**Dónde.** La tabla `statutory_tax_rates` guarda 18 y 16 con su vigencia; las mismas tasas están como literal en `api/markets/do/returns/simplified-regime-return.ts:52`, `api/markets/do/taxes/excise.ts:52` y `api/markets/do/purchases/received-ecf.ts:35`.

**Daño.** Si la ley cambia la tasa, la tabla se actualiza con una migración y tres cálculos siguen con la vieja. Hoy coinciden.

**Única fuente.** `statutory_tax_rates`, leída por fecha. **Control.** Un verificador que no admite una tasa legal como número en `markets/**` fuera de las migraciones.

### FU-10 · Media · Copia — El mismo formato, escrito hasta diecisiete veces

**Dónde.** Expresiones repetidas (`herramientas/repeticiones.mjs regex`): fecha ISO 17, quitar acentos 14, UUID 13, mes 11, moneda 10 en la API y 7 en los clientes, país 10 y 7, correo 4, RNC 4. IBAN, con su algoritmo completo, dos veces: `api/common/validators/bank-identifiers.validator.ts:15` y `web/shared/validators/bank-identifiers.validator.ts:8`.

**Prueba.** La del correo ya no es la misma: `api/common/validators/is-verification-target.validator.ts:25` exige un dominio que termine en letras; `api/users/users.service.ts:1060`, `web/features/settings/my-profile/my-profile.page.ts:428`, `web/features/settings/system/smtp/smtp.page.ts:25` y `web/features/invoices/components/invoice-email-dialog/invoice-email-dialog.component.ts:15` se conforman con un punto.

**Única fuente.** Una biblioteca `libs/shared/formats` (dominio puro, sin Angular ni Nest). **Control.** `verify:shared-formats`: esas expresiones no se escriben fuera de ella.

### FU-11 · Media · Copia — La caja rehace la aritmética del servidor

**Dónde.** `caja/domain/cart.ts` calcula bruto, descuento, impuesto y reparto por línea, lo mismo que el motor de impuestos de ventas de la API; el tope de descuento del cajero está en `api/pos/till-discounts.ts:17` y en `cart.ts:232`.

**Daño.** La caja vende sin conexión, así que el cálculo tiene que estar en los dos lados. Lo que no puede es estar escrito dos veces: un centavo de diferencia es un comprobante firmado que no cuadra con su venta.

**Única fuente.** Una biblioteca compartida con la aritmética de la línea y del documento, que usan la API y la caja. **Control.** Los mismos casos de prueba, uno solo, para los dos.

### FU-12 · Media · Contradicción — Cantidades redondeadas con reglas distintas

**Dónde.** El motor es único (`@virtex/shared/money`), pero hay unas veinte envolturas con el mismo nombre en la API. `api/fixed-assets/fixed-asset-events.service.ts:1550` redondea la cantidad a 4 decimales; el resto, a 6. Tres copias del cliente no usan el motor: `web/features/payroll/parameters/parameters.page.ts:421`, `web/features/inventory/lots/lot-lines-editor.component.ts:17`, `web/features/inventory/data/product-units.service.ts:25`.

**Y desde cuánto se considera cero.** `1e-9` en Inventario (`stock-ledger.service.ts:19`, `stock-lot-allocation.ts:12`, `inventory-adjustments.service.ts:28`) y `0.000001` en Compras (`purchase-agreements.service.ts:16`, `goods-receipts.service.ts:20`, `purchase-orders.service.ts:38`): una recepción puede quedar completa para Compras y con resto para Inventario.

**Única fuente.** `roundQuantity`, su escala y su tolerancia, exportadas desde `@virtex/shared/money`. **Control.** El verificador de redondeos ya existe: se amplía a las cantidades y al cliente. (El activo fijo lo corrige la sesión de Contabilidad.)

### FU-13 · Media · Copia — Dos mecanismos para numerar documentos

**Dónde.** `api/shared/document-sequences/document-sequences.service.ts` (prefijo que la empresa elige, 8 cifras: facturas y cotizaciones) y `api/shared/numbering/document-numbers.ts` (prefijo fijo por año, 6 cifras: recibos, requisiciones, órdenes, recepciones, ajustes, transferencias, notas de débito, activos y asientos), que además guarda todo en una tabla llamada `journal_entry_sequences`.

**Daño.** En Configuración › Secuencias la empresa puede cambiar el prefijo de una factura y no el de una orden de compra, sin que nada lo explique.

**Única fuente.** `document_sequences`, con un registro donde cada módulo declara sus tipos de documento. **Control.** Una prueba que compara los tipos declarados con los que piden número.

### FU-14 · Baja · Copia — Funciones idénticas en más de un archivo

27 grupos (`herramientas/repeticiones.mjs funciones`). Los que son regla y no casualidad: la antigüedad por sucursal (`api/accounts-payable/accounts-payable.service.ts:1906` y `api/customers/customer-payments.service.ts:706`), leer una fecha de un archivo (`api/journal-entries/journal-entry-import.service.ts:421` y `api/reconciliation/parsers/csv-parser.service.ts:184`), `isCitedMessage` (`api/i18n/i18n.service.ts:331` y `libs/shared/ui-i18n/src/lib/cited-messages.ts:18`) y las líneas de un documento en el cliente (`new.page.ts:400` = `quote-form.page.ts:259`; órdenes `form.page.ts:210` = `quote-form.page.ts:164`).

**Control.** `verify:repeated-code`, con el número actual como techo que solo baja.

### FU-15 · Media · Copia — La caja copió la fontanería del cliente web

**Dónde.** `caja/core/csrf-token.ts:2` lo dice: «Ported verbatim from the web client». También la prueba de que no es un robot (`recaptcha.ts`), la clave de operación única (`domain/idempotency.ts`), la sesión vencida, los avisos y el significado del estado fiscal (`domain/fiscal-standing.ts` contra `web/shared/fiscal/submission-status.ts`).

**Daño.** El protocolo de seguridad está en dos sitios: endurecerlo en uno deja el otro como estaba.

**Única fuente.** `libs/shared/util-auth` para el protocolo de sesión y `@virtex/shared/types` para el significado de los estados. **Control.** `verify:repeated-code` compara también web y caja.

---

## Plano 3. El mismo hecho, guardado dos veces

### FU-16 · Alta · Contradicción — «Total facturado» del cliente lo escribe quien quiera

**Dónde.** `api/customers/entities/customer.entity.ts:209`. **Prueba.** Ningún servicio lo calcula; el cuerpo de alta y edición lo acepta del navegador (`api/customers/dto/create-customer.dto.ts:141`).

**Daño.** Una cifra de dinero que no sale de las facturas y que cualquiera con permiso de editar puede fijar. Eso no es un total: es un campo libre con nombre de total.

**Única fuente.** Las facturas. **Corrección.** Quitar la columna y el campo; donde haga falta se calcula. **Control.** La migración y la prueba del DTO.

### FU-17 · Media · Copia — La existencia de un producto está en tres sitios y nadie los cuadra

**Dónde.** `stock_movements` es el hecho; `stock_levels` y `products.stock` son sumas. Quien escribe es uno solo (`api/inventory/stock-ledger.service.ts:260`), y eso está bien.

**Prueba.** En la base de pruebas, 81 de 1,369 productos no cuadran, todos por datos sembrados a mano, no por el producto. Sirve igual como prueba de lo que falta: la base los admitió y nada avisó.

**También el valor.** Cantidad por costo está escrito en nueve archivos, entre ellos `inventory-posting.service.ts:26`, `inventory.service.ts:687`, `goods-receipts.service.ts:171` e `invoices.service.ts:1161`. Donde se redondea es siempre a dos decimales, y no todos redondean en el mismo momento: el costo de una venta se suma sin redondear y cada movimiento se redondea, así que el kardex y el mayor pueden separarse en centavos.

**Única fuente.** `stock_movements`, y una función para el valor de una cantidad a su costo. **Corrección.** Un control de cuadre en el trabajo nocturno, con su métrica y su alerta, y la base que no deja escribir la suma fuera del libro.

### FU-18 · Media · Contradicción — Dirección, contacto y plazo del cliente, dos veces

**Dónde.** `customers.paymentTerms` (texto) y `payment_term_days` (número); los campos de contacto y dirección en `customers`, y las tablas `customer_contacts` y `customer_addresses`. **Prueba.** `customer_addresses` no la lee ni la escribe nadie; `customer_contacts` la leen la cobranza (`api/collections/collections.service.ts:108`) y los pedidos por correo (`api/sales/inbox/order-mail.handler.ts:74`), y nada la llena: ni un DTO, ni un servicio, ni una pantalla.

**Daño.** La cobranza y el buzón de pedidos buscan un contacto que nadie puede cargar.

**Única fuente.** Las tablas de contactos y direcciones, con uno principal; los campos sueltos se migran a ellas. El plazo, en días.

### FU-19 · Media · Sobrante — Tablas y columnas que no usa nadie

**Dónde.** `herramientas/tablas-sin-uso.mjs`. Tablas de una localización anterior: `coa_templates`, `localization_templates`, `tax_templates`, `tax_groups`, `tax_rules`, `tax_schemes`, `tax_configurations`, `tax_categories`, `report_definitions`, `einvoice_provider_configs`; más `dim_time`, `supplier_portal_users` y `locations`, que dice lo mismo que `bin_locations` y tiene la bodega en dos columnas (`warehouseId` y `warehouse_id`). Columnas: `customers.groupId`, `customers.defaultSalesAccountId`, `taxes.taxGroupId`, `reports.fileUrl`, `intercompany_transactions.currency` junto a `currency_code`, y una docena más.

**Daño.** Quien busca «dónde se configuran los impuestos» encuentra siete tablas, y seis no hacen nada.

**Corrección.** Una versión deja de nombrarlas y la siguiente las borra, como pide la regla de migraciones. **Control.** `verify:unused-schema`: una tabla o columna sin uso no pasa.

### FU-20 · Media · Copia — El banco, escrito a mano junto a su catálogo

**Dónde.** Existe `banks`, y el nombre se teclea en `employees.bank_name` y `supplier_bank_accounts.bank_name`; `bank_accounts` guarda copia de nombre y SWIFT y la sincroniza a mano (`api/treasury/banks.service.ts:121`).

**Daño.** «Popular», «Banco Popular» y «BPD» son tres bancos en el archivo de pago de nómina.

**Única fuente.** `banks`, por identificador.

### FU-21 · Baja · Sobrante — Puesto, departamento e invitación de la persona

**Dónde.** `users.department` no se escribe nunca y se sigue respondiendo (`api/users/dto/user-response.dto.ts:245`); `users.job_title` convive con `employees.job_title`; `users.invitationToken`, con `organization_invitations`.

**Única fuente.** El empleado para lo laboral y `organization_invitations` para la invitación. Se corrige con el bloque 5.

---

## Plano 4. Interfaz

### FU-22 · Media · Contradicción — El mismo estado, de otro color según la pantalla

**Dónde.** Unas veinte tablas de estado → tono, una por pantalla, y dos tipos para el tono (`DocumentTone` y `VxTone`).

**Prueba.** La factura de proveedor abierta o pagada en parte es «información» en la lista (`web/features/accounts-payable/list/list.page.ts:131`) y «neutra» en su detalle (`detail/detail.page.ts:435`); la retenida, «borrador» en una y «neutra» en el otro. «Pagada en parte» es advertencia en ventas (`web/core/services/invoice-status.ts`) e información en compras.

**Única fuente.** Una tabla por documento con nombre, tono y significado de cada estado, junto a su contrato. La factura de venta ya lo hace: ese es el modelo. **Control.** El tipo exige todos los estados, y una regla no deja declarar tonos en una pantalla.

### FU-23 · Media · Contradicción — El mismo estado, con otra palabra

**Dónde.** 13,994 textos, 11,529 distintos: 2,465 están repetidos con otra clave («Nombre» 42 veces, «Fecha» 40, «Eliminar» 27, «Cancelar» 25).

**Prueba.** El mismo estado cambia de palabra: «Contabilizado» y «Registrado»; «Pendiente de aprobación», «Por aprobar» y «En aprobación»; «Anulada» y «Cancelada»; «Vencida» y «Caducada».

**Única fuente.** Un vocabulario `common.*` para acciones, campos y estados, y las claves del módulo solo para lo que es suyo. **Control.** `i18n:verify` deja de admitir un texto que ya está en el vocabulario común.

---

## Plano 5. Configuración y despliegue

### FU-24 · Alta · Contradicción — Unas cuarenta variables no pasan por el esquema

**Dónde.** `api/config/env.validation.ts` valida 153 variables al arrancar, pero `tools/verify/env-schema.mjs` **exime** a los `*.config.ts`, y ahí se leen directamente: `api/auth/auth.config.ts:123-296`, `api/saas/saas.config.ts:124-173`, `api/extensions/config/plugin-policy.config.ts:35`.

**Prueba.** `auth.config.ts:261` hace `parseInt(process.env['AUTH_MAX_FAILED_ATTEMPTS'] || '5', 10)`. Con `AUTH_MAX_FAILED_ATTEMPTS=abc` el resultado es `NaN`: la API arranca sin decir nada y el valor llega a la consulta que bloquea la cuenta (`api/auth/services/security-analysis.service.ts:234`).

**Daño.** Un error de tecleo en una variable de seguridad no se ve hasta que alguien prueba contraseñas.

**Única fuente.** El esquema: nombre, tipo, valor por omisión y explicación. **Control.** Se quita la excepción de `verify:env-schema`.

### FU-25 · Media · Contradicción — El valor por omisión, escrito otra vez donde se lee

**Dónde.** 80 lecturas de 67 variables repiten el valor por omisión del esquema (`herramientas/configuracion.mjs`). **Prueba.** Varias no coinciden o no existen en él: `API_PUBLIC_URL` en cuatro sitios, `REDIS_HOST`, `DB_NAME`, `FRONTEND_URL`, `WEBAUTHN_RP_ID`, `EINVOICE_TIMEOUT_MS`, `SMS_GLOBAL_DAILY_LIMIT`.

**Única fuente.** El esquema; quien lee usa un tipo con todas las variables ya resueltas. **Control.** `verify:env-schema` rechaza un segundo argumento.

### FU-26 · Media · Contradicción — Cuánto dura una sesión, con dos nombres

**Dónde.** `JWT_EXPIRATION_TIME` (una hora si no se dice, `api/config/env.validation.ts:523`, usada en `api/auth/auth.module.ts:121`) y `JWT_ACCESS_EXPIRATION` (quince minutos, `api/auth/auth.config.ts:123`, usada por el servicio de tokens). `.env.example:95,97` documenta las dos.

**Única fuente.** `JWT_ACCESS_EXPIRATION`; la otra se retira.

### FU-27 · Baja · Contradicción — Versiones de los servicios

**Dónde.** Redis es 7 en el CI, en compose y en el README, y 7.1 en AWS (`deploy/terraform/services/redis.tf:28`). El producto es `0.0.0` en `package.json` y `1.0.0` en la aplicación de escritorio. Node sí tiene una sola fuente (`.nvmrc`).

**Única fuente.** Un archivo de versiones que leen todos. **Control.** `verify:toolchain-versions`.

---

## Plano 6. Documentación

### FU-28 · Baja · Contradicción — Cifras copiadas que se quedaron viejas

**Dónde.** «190 tablas», «242 tablas» y «4.690 pruebas» en `docs/arquitectura/00`, `01`, `02`, `05`, `09`, `14` y en los ADR 0002, 0004 y 0005; «~55 módulos» en `README.md:3`; «79 carpetas» en el ADR 0003. **Prueba.** Hoy son 279 tablas, 219 o más aisladas y 7,277 pruebas de la API.

**Única fuente.** Un documento generado con las cifras y los demás enlazándolo; en un ADR, la cifra lleva su fecha. **Control.** Se regenera en el CI y falla si cambió.

### FU-29 · Baja · Contradicción — Dos documentos con el mismo nombre

**Dónde.** `AUDITORIA_SEGURIDAD_AUTENTICACION.md` en la raíz (877 líneas) y en `docs/auditorias/` (828, distinto). Otras cuatro auditorías viven en la raíz; el despliegue se explica en `docs/DEPLOYMENT.md`, `docs/operacion/despliegue-y-monitoreo.md` y `deploy/terraform/README.md`; hay fotos viejas (`docs/MODULE_ANALYSIS.md`, `TAB_ARCHITECTURE.md`) mezcladas con documentos vivos.

**Corrección.** Un índice; lo histórico, a `docs/historico/` con su fecha; un solo documento de despliegue. **Control.** `verify:docs`: enlaces vivos y ningún nombre repetido.

### FU-30 · Baja · Copia — Las herramientas también se copian

**Dónde.** Los verificadores de `tools/verify` repiten `stripComments` (4), recorrer carpetas (4), y generar un RNC válido (3). Es donde más daño hace: un verificador que quita mal los comentarios deja pasar lo que vigila.

**Única fuente.** `tools/verify/support/`. **Control.** `verify:repeated-code` también mira `tools/`.

---

## Plano 7. Servidor contra servidor

La segunda pasada pregunta lo mismo dentro de la API: el mismo hecho, calculado o leído por dos módulos.

### FU-31 · Alta · Contradicción — Quién tiene un permiso, preguntado de cuatro maneras

**Dónde.** El dueño es `api/roles/contracts/member-access.contract.ts` (`loadMemberAccess`, `loadMembersAccess`). La misma consulta está escrita otra vez en `api/workflow-engine/workflow-directory.service.ts:113` y `:156`, `api/notifications/recipients.ts:21` y `api/notifications/notifications.service.ts:43`.

**Prueba.** La de flujos une `user_roles` con `roles` **sin decir de qué empresa** (líneas 118 y 119), y esas dos tablas no tienen aislamiento por fila: el filtro es de quien consulta. Una persona que administra la empresa B y es miembro sin roles de la A (`herramientas/permiso-ajeno.sql`, dentro de una transacción que se deshace):

| Consulta | Roles que le ve en A |
|---|---|
| Flujos | 1, el de administrar B |
| Notificaciones y `member-access` | 0 |

**Daño.** Es de seguridad. Un permiso de otra empresa cuenta en esta: se le pueden asignar tareas de A (`workflow-definitions.service.ts:333`, `workflow-engine.controller.ts:197`) y le llegan los avisos de fallo de los flujos de A, con el asunto del documento (`workflow-notifier.service.ts:72`). Además, `:156` deja fuera los roles de plataforma, que las otras sí cuentan.

**Única fuente.** `member-access.contract.ts`, con una función más: quién tiene un permiso en una empresa. **Control.** Un verificador que no deja leer `user_roles` fuera de `roles/contracts`, y una prueba con una persona en dos empresas.

### FU-32 · Alta · Contradicción — Qué cuenta como venta, con dos reglas

**Dónde.** `api/shared/database/sales-documents.ts` («One rule, as SQL, for every figure that adds up sales») la usan la rentabilidad, los gráficos y el inicio. Las variables de las hojas de cálculo tienen la suya: `api/datasheets/services/datasheet-variables.service.ts:38`, `:220`, `:390` y `:447`.

**Prueba.** La segunda deja fuera la factura acreditada por completo pero resta su nota —el defecto exacto que describe el comentario de la primera—, no suma las notas de débito y resta las notas anuladas. En la base de pruebas (`herramientas/ventas.sql`) **41 de 799 meses no coinciden**, hasta por 6,955.80.

**Daño.** La hoja de cálculo y el panel dan ventas distintas del mismo mes, y una venta devuelta el mismo día sale en negativo.

**Única fuente.** `countsAsSaleSql` y `saleSignSql`. **Control.** Una prueba que pide la misma cifra a todos los que la dan, y un verificador que no deja filtrar `invoices` por estado para sumar ventas.

### FU-33 · Alta · Contradicción — «Ventas de hoy» no incluye las de la caja

**Dónde.** «Ventas de hoy» (`api/dashboard/headline-figures.service.ts:29`), los gráficos de ventas (`api/dashboard/dashboard-charts.service.ts:62` y `:158`), la rentabilidad (`api/reports/profitability.service.ts`) y las variables de las hojas leen solo `invoices`. Un ticket vive en `pos_sales` y nunca es una factura guardada (`api/pos/pos-sale-fiscal-document.ts`).

**Prueba.** En la base de pruebas hay 88 tickets por 98,192.40 que ninguna de esas cifras suma. Una empresa tiene tickets por 53,100.00 y facturas por 27,450.00: el panel solo conoce las segundas. El libro mayor y los formatos de la DGII sí leen las dos.

**Daño.** Un comercio abre el inicio y ve ventas de 0.00 con la caja vendiendo. Los productos más vendidos y la rentabilidad salen de la parte pequeña.

**Única fuente.** Una vista de ventas, con las líneas de facturas, notas, tickets y devoluciones en la moneda de la empresa, de la que leen todas. **Control.** La prueba de FU-32, con un ticket y una devolución de caja dentro.

### FU-34 · Alta · Contradicción — Un recibo pagado con cheque no se puede declarar en el 623

**Dónde.** Hay dos enumeraciones con el mismo nombre, `PaymentMethod`: la de facturas (`api/invoices/entities/invoice.entity.ts:88`: `CHECK`, `CREDIT_CARD`, `DEBIT_CARD`) y la de recibos (`api/customers/entities/customer-payment.entity.ts:25`: `CHEQUE`, `CARD`). Y un catálogo, `PAYMENT_SETTLEMENT_KINDS` (`api/markets/contracts/payments.ts:10`), que ya sirve la pantalla de métodos de pago.

**Prueba.** `RECEIPT_METHOD` traduce recibos con las palabras de las facturas (`api/compliance/returns/return-dataset.ts:828`, usado en `:523`): `CHEQUE` no está en la tabla y cae en `OTHER`. El 623 solo admite transferencia y cheque (`api/markets/do/returns/state-withholdings-623.ts:119`) y marca la fila como incompleta, «falta la columna 6».

**Daño.** El Estado paga con cheque. Esa retención no se puede declarar, y la persona ve que falta un dato que sí escribió. El formulario del recibo, además, ofrece una lista fija (`web/features/customer-receipts/form/form.page.html:90`) y no los métodos que la empresa configuró.

**Única fuente.** El método de pago de la empresa, con su clase del catálogo, en el recibo igual que en la factura. **Control.** El compilador: la traducción pasa a ser `Record<PaymentSettlementKind, …>`.

### FU-35 · Media · Contradicción — Cinco formas de escribir un importe o una fecha

**Dónde.** `api/i18n/i18n.service.ts:305` y `:319`, `api/invoices/services/invoice-renderer.service.ts:200`, `:294` y `:604`, `api/mail/mail-template.helpers.ts:88` y `:105`, `api/notifications/amount-format.ts:27`, `api/notifications/listeners/ai-notifications.listener.ts:178`, `:191` y `:201`.

**Prueba.** La última formatea solo con el idioma, sin el país: es el defecto que `amount-format.ts` cuenta como corregido (`1475,00 DOP` junto a `RD$1,475.00`).

**Única fuente.** Un formateador por empresa —idioma, país, moneda y zona— que usan correos, avisos y documentos. **Control.** `Intl` solo se puede usar ahí dentro.

### FU-36 · Media · Contradicción — Qué monedas no tienen decimales

**Dónde.** El catálogo ISO lo dice (`api/currencies/currency-catalogue.ts:69`, `minorUnitsFor`). Tres sitios tienen su lista: `api/saas/listeners/billing-notifications.listener.ts:147` (5 monedas), `api/saas/saas.config.ts:146` (16) y `web/core/models/plan.model.ts:45` (16, «Mirrors the server's list»).

**Daño.** Con XAF, XOF, UGX y otras ocho, el aviso de un cobro fallido divide entre 100 lo que la pantalla de planes no divide.

**Única fuente.** `minorUnitFactor`, sobre el catálogo; el cliente recibe el factor con el precio (`minorUnits` ya viaja). **Control.** La prueba recorre el catálogo entero.

### FU-37 · Media · Contradicción — Dos calendarios en el mismo servidor

**Dónde.** `organizationToday` es la regla. Usan el reloj de la base o el del servidor: `api/accounts-payable/vendor-debit-notes.service.ts:377` (la fecha del asiento que anula una nota), `api/invoices/invoices.service.ts:3053` y `api/inventory/contracts/sellable-product.contract.ts:88` (qué tasa está vigente), `api/ai/forecasting/forecasting.service.ts:204` y `api/accounting/inbox/accounting-inbox.provider.ts:84`.

**Prueba.** Doce líneas más abajo, el propio `invoices.service.ts:3065` avisa: «Not `new Date().toISOString()`». En Santo Domingo, de ocho de la noche a medianoche, las dos fechas no coinciden.

**Daño.** Una nota anulada la noche del 31 se revierte en el mes siguiente, y una tasa nueva empieza a cobrarse cuatro horas antes.

**Única fuente.** `organizations/contracts/fiscal-today.contract.ts`. **Control.** `verify:server-calendar` ya existe y no ve ninguno de los cinco: no mira el SQL (`CURRENT_DATE`) ni la forma `(fecha ?? new Date().toISOString()).slice(0, 10)`. Se amplía a las dos.

### FU-38 · Media · Contradicción — La misma persona, con dos huellas en los registros

**Dónde.** El correo se resume en 12 caracteres y normalizado en ocho sitios (`api/auth/services/impersonation.service.ts:23`, `session.service.ts:332`, `enterprise-sso.service.ts:52`, `mfa-orchestrator.service.ts:30`, `:453` y `:477`, `social-auth.service.ts:29`, `registration.service.ts:161` y `:746`, `api/mail/mail.processor.ts:45`), y en 16 y **sin normalizar** en `api/auth/events/auth.events.ts:128` y `api/auth/listeners/auth-audit.listener.ts:32`, `:53` y `:84`. La IP y el navegador, en 16 (`auth.service.ts:431`) y en 12 (`mfa-orchestrator.service.ts:478`).

**Daño.** Ante un incidente no se puede seguir a una persona: sus intentos llevan una huella en un registro y otra en el otro.

**Lo mismo, con los tokens.** El resumen de un token se escribe a mano once veces (`users.service.ts:674`, `:749`, `:776`, `:863` y `:949`, `token.service.ts:231`, `session.service.ts:458`, `account-unlock.service.ts:30`, `password-recovery.service.ts:30`, `mcp-oauth.service.ts:45`, `api-key-token.ts:50`).

**Única fuente.** `common/security/fingerprints.ts`: `logFingerprint` y `tokenDigest`. **Control.** `createHash` prohibido en `auth`, `users`, `mail` e `integrations`.

### FU-39 · Media · Contradicción — Buscar un texto

**Dónde.** `api/common/database/search-term.ts:22` (`likeTerm`) escapa `%` y `_`. Se define otra vez en `journal-entries.service.ts:1666`, `workflow-definitions.service.ts:599`, `fixed-assets.service.ts:960` y `document-flow.service.ts:627`, y en línea en `forecasting.service.ts:94`, `workflow-directory.service.ts:40`, `workflow-instances.service.ts:87`, `capitalization.service.ts:492`, `product-images.service.ts:234` y `stock-lots.service.ts:133`. **No se escapa** en `api/users/users.service.ts:229` ni en `api/documents/documents.service.ts:75`.

**Prueba.** Buscar `_` en Usuarios o en Documentos devuelve a todos. Y un producto se encuentra por su código de barras en la API pública (`inventory.service.ts:351`) y no en la lista del ERP (`:337`).

**Única fuente.** `likeTerm`, y por entidad una lista de las columnas en que se busca. **Control.** `ILIKE` con un término que no venga de `likeTerm` no pasa.

### FU-40 · Media · Copia — Tres maneras de cifrar lo guardado

**Dónde.** Con el mismo `ENCRYPTION_SECRET` y formatos distintos: `api/shared/utils/crypto.util.ts:79` (sal `AUTH_SALT`, sin marca de clave: prueba todas) y `api/common/database/encrypted-column.transformer.ts:112` (sal propia, con marca de clave). Aparte, `api/auth/services/oauth-state.service.ts:84`, con su clave, que es correcto que sea otra. El almacén de certificados (`certificate-vault.service.ts`) usa KMS y se queda.

**Daño.** Rotar la clave son dos trabajos distintos, y solo uno de los formatos dice con qué clave se cifró cada dato, que es lo que permite saber cuándo se puede retirar la anterior.

**Única fuente.** Un anillo de claves con su marca, y un propósito por uso; los dos formatos viejos se siguen leyendo. **Control.** `verify:crypto` existe y ya dice «una sola derivación de clave» y «cada sobre lleva versión»; el primero de estos dos no la lleva y pasa. Se amplía: `createCipheriv` solo en ese archivo y en el almacén de certificados.

### FU-41 · Media · Copia — Los ajustes de la empresa, leídos por quince módulos

**Dónde.** Hay contratos (`api/organizations/contracts/`: moneda, cuentas, identidad fiscal, fecha…), y aun así quince módulos leen la tabla `organization_settings` por su cuenta (`herramientas/dentro.mjs lectores`); entre ellos: `price-resolver.service.ts:157`, `overdue-invoices.notifier.ts:65`, `me.public.controller.ts:62`, `payroll-run.service.ts:514`, `fiscal-archive.service.ts:341`, `vendor-bills-data-transfer.provider.ts:142`, `landed-costs.service.ts:82` y `:164`, `purchase-orders.service.ts:464`, `budget-control.service.ts:264`, `chart-of-accounts.service.ts:241`, `opening-balances-data-transfer.provider.ts:206` y `consolidation.service.ts:978`.

**Daño.** Es lo que impide partir esa tabla (T-07 de la otra auditoría): cada columna que se mueve rompe consultas que nadie ve desde su dueño.

**Única fuente.** Los contratos. **Control.** El nombre de la tabla, prohibido fuera de `organizations`, con el número actual como techo que solo baja.

### FU-42 · Media · Contradicción — El cliente que nace de un prospecto

**Dónde.** `api/sales/services/leads.service.ts:36` crea el cliente con su propio repositorio; el resto del producto pasa por `customers.service.ts` (documento, régimen, país, consumidor final).

**Prueba.** No llama a ninguna de esas comprobaciones, no va en una transacción —si falla la oportunidad, el cliente queda creado—, y nombra la oportunidad en español fijo, «Oportunidad desde Lead». El prospecto comparte la enumeración del cliente (`api/sales/entities/lead.entity.ts:34`), así que «convertido» se escribe `INACTIVE`, igual que «descartado».

**Única fuente.** `CustomersService.create`, dentro de la misma transacción; el prospecto, con sus propios estados. **Control.** El repositorio de `Customer` no se inyecta fuera de `customers`.

### FU-43 · Media · Copia — Cliente y proveedor, dos veces lo mismo

**Dónde.** `api/customers/customers.service.ts:75` y `api/suppliers/suppliers.service.ts:49` (identidad, régimen, importación), sus DTO, sus proveedores de datos y sus tres formularios en el cliente (`customer-form`, `quick-create`, `supplier-form`).

**Prueba.** Ya se separaron: un RNC de proveedor repetido se compara sin guiones ni espacios y dice quién lo tiene (`suppliers.service.ts:264`); el de un cliente solo se compara letra por letra, en el índice (`UQ_customers_org_tax_id`), y no dice con quién choca.

**Única fuente.** Un contrato de «parte» —documento, régimen, dirección, contacto, clave para comparar— que usan los dos módulos, sin juntar las tablas. **Control.** La misma tabla de casos, ejecutada contra los dos.

### FU-44 · Media · Copia — El importe de una línea, en Compras

**Dónde.** `cantidad × precio`, su impuesto y su suma están en `purchase-orders.service.ts:685`, `rfqs.service.ts:203` y `:343`, `procurement.service.ts:318`, `purchase-agreements.service.ts:185` y `:261` (en SQL, redondeando a 2 fijos), `replenishment-plan.ts:111` (suma primero y redondea después), `procurement.copilot-tools.ts:84` (no redondea) y `vendor-bill-figures.service.ts:144`.

**Daño.** El asistente anuncia un subtotal que puede no ser el de la orden que crea, y el consumo de un acuerdo en una moneda sin decimales no cuadra con sus órdenes.

**Única fuente.** La biblioteca de FU-11, también para Compras. **Control.** El mismo que FU-11.

### FU-45 · Media · Contradicción — Tres lectores de archivos CSV

**Dónde.** `api/data-transfer/data-transfer.service.ts:525`, `api/journal-entries/parsers/file-parser.service.ts:64` y `api/reconciliation/parsers/csv-parser.service.ts`.

**Prueba.** El producto exporta con `sep=;`. El primero lo entiende y detecta el punto y coma; el de asientos supone la coma, así que no lee el archivo que el propio producto exporta.

**Única fuente.** Un lector común, y cada módulo pone solo sus columnas. **Control.** `Papa.parse` y `ExcelJS` en un solo archivo cada uno. (El de asientos lo corrige la sesión de Contabilidad.)

### FU-46 · Baja · Contradicción — Qué dirección es interna

**Dónde.** `api/common/net/outbound-address.ts` («one implementation instead of one per feature») y `api/workflow-engine/validation/workflow-graph.validator.ts:679`.

**Prueba.** El diseñador de flujos acepta `168.63.129.16`, `198.18.0.0/15` o `[::ffff:a9fe:a9fe]`; al ejecutar, la primera las rechaza. No hay agujero, porque la que manda es la de ejecución: el flujo se publica y falla después.

**Única fuente.** `outbound-address.ts`. **Control.** La prueba del validador usa la misma lista.

---

## Plano 8. Cliente contra cliente

### FU-47 · Alta · Contradicción — Elegir una cuenta, treinta y tres veces

**Dónde.** 33 campos buscan una cuenta contable, cada uno con su `searchX`, `resolveX` y `accountLabel`. **28 piden un número fijo de cuentas y descartan después las que no sirven**: `web/features/accounts-payable/form/form.page.ts:484`, `debit-note-form.page.ts:103`, `supplier-form.ts:217`, `landed-costs.page.ts:74`, `dimensions.page.ts:98`, `budget-form.page.ts:83`, diecinueve de activos fijos… Dos lo saben y piden el triple (`subsidiaries.page.ts:185`, `settings-section.component.ts:318`).

**Prueba.** En una factura de proveedor, con un plan de solo 61 cuentas:

![El campo ofrece 8 de las 13 cuentas que sirven](capturas/fuv-cuentas-que-faltan.png)

Faltan «Inventarios», «Gastos Pagados por Anticipado», «Servicios Públicos», «Diferencia Cambiaria No Realizada» y «Otros Gastos». La consulta, además, no pide un orden (`api/chart-of-accounts/chart-of-accounts.service.ts:540`): cuáles faltan puede cambiar de un día a otro. Lo mismo pasa con los servicios al elegir producto (`adjustment-form.page.ts`, `transfer-form.page.ts`).

**Daño.** La persona no ve la cuenta que necesita, entiende que no existe y crea otra o usa una equivocada. Con un plan de mil cuentas, el campo puede abrir vacío.

**Y no coinciden en qué sirve.** «Se puede cargar» es `isPostable` en costos de importación, `isPostable && isActive` en dimensiones e `isChargeable` en el resto; una cuenta bloqueada se ofrece en los dos primeros.

**Única fuente.** El filtro, en el servidor (`GET /chart-of-accounts?purpose=…`), con su orden; en el cliente, un campo por entidad (`vx-account-picker`, `vx-product-picker`…). **Control.** Un verificador que no deja filtrar el resultado de una búsqueda con límite.

### FU-48 · Alta · Contradicción — La respuesta vieja gana

**Dónde.** `web/core/http/reads/refreshable.ts` resuelve cómo se lee y se vuelve a leer una pantalla: «the last one asked is the one answered». Lo usan **2** archivos. Los demás lo hacen a mano: 197 cargas, 10 protegidas, y **143 se piden desde más de un sitio sin anular la anterior** (`herramientas/carreras.mjs todas`).

**Prueba.** En Facturas se elige «Cobrada» y enseguida «Todos». Si la primera respuesta tarda más, se queda:

![El filtro dice «Todos» y la lista está vacía, aunque hay una factura](capturas/fuv-carrera-respuesta-vieja.png)

**Daño.** La lista enseña los datos de otro filtro, con el nombre del nuevo encima, y nada lo delata. Es más probable justo donde más duele: con conexión lenta y con muchos datos. En Cobranza o en Antigüedad son cifras equivocadas.

**Única fuente.** `refreshable`, ampliado con filtros y página, para toda lectura de una pantalla. **Control.** Un verificador que no deja un `subscribe` dentro de un `load`, con el número actual como techo que solo baja.

### FU-49 · Media · Contradicción — Dos servicios para la misma dirección

**Dónde.** Nueve direcciones (`herramientas/dentro.mjs llamadas`): el plan de cuentas (`accounting.service.ts:16` y `:29`, `chart-of-accounts.service.ts:99` y `:112`), los asientos (`core/services/journal-entries.ts:80`, `features/accounting/data/journal-entries.service.ts:102`), las tres acciones sobre un comprobante (`core/services/einvoicing.ts:201`, `:206` y `:211`, `features/settings/data/fiscal-settings.service.ts:494`, `:499` y `:503`), las sesiones (`core/services/session.service.ts`, `features/settings/data/security.service.ts:40`) y los ajustes del régimen fiscal (`fiscal-settings.service.ts:453`, `integrations.page.ts:139`).

**Prueba.** Las acciones del comprobante devuelven `FiscalSubmissionView` en uno y `unknown` en el otro. `SessionService` no lo usa nadie y declara otra forma de `UserSession`.

**Única fuente.** Un servicio por recurso, en `core/api`. **Control.** `dentro.mjs llamadas`, como verificador, con techo cero.

### FU-50 · Media · Copia — Pantallas gemelas

**Dónde.** 140 pares de tramos iguales en `.ts` y 168 en `.html` (`herramientas/dentro.mjs clones`). Los mayores: rentabilidad por cliente y por producto (una pantalla escrita dos veces), los cuatro estados financieros, orden de compra y requisición, acuerdo y solicitud de cotización, notas de débito, pagos y recepciones, los filtros de existencias, movimientos, lotes, reservas y predicciones, cliente y proveedor, clave de API y webhook, y las tres pantallas de contraseña.

**Daño.** Una corrección se hace en una y se olvida en la gemela; así nacieron FU-22 y FU-23.

**Única fuente.** Un informe con su dimensión como parámetro; un editor de líneas; una barra de filtros. **Control.** `verify:repeated-code` también con plantillas, con techo que solo baja. (Los estados financieros los corrige la sesión de Contabilidad.)

### FU-51 · Baja · Contradicción — De porcentaje a fracción

**Dónde.** `web/shared/directives/percent-input.directive.ts:85` convierte y redondea. A mano, sin redondear: `parameters.page.ts:309` y `:331`, `settings-section.component.ts:267`, `withholding-regimes.page.ts:159`, `tax-jurisdictions.page.ts:163`, `taxes.page.ts:154`, `agreement-new.page.ts:111`, `rfq.page.ts:124` y `cashflow.page.ts:167`.

**Prueba.** `0.35 / 100` da `0.0034999999999999996`. Pasa con 2,760 de los 10,000 porcentajes de dos decimales entre 0.01 y 100. Hoy la columna de la base lo redondea al guardar; lo que se compara o se enseña antes, no.

**Única fuente.** La directiva. **Control.** `/ 100` prohibido en `features`, salvo lista con motivo.

### FU-52 · Baja · Copia — Piezas pequeñas que cada pantalla rehace

**Dónde.** «Hoy»: nueve funciones locales que solo llaman a `tenantToday()` (`payment.page.ts:376`, `invoices/new/new.page.ts:1245`, `taxes.page.ts:204`…). `localStorage`: 18 archivos con su `try` y su nombre de clave, unas por persona y empresa y otras no. Buscar mientras se escribe: once con su propia espera, de 250 o 300 ms.

**Única fuente.** `tenantToday()`, un almacén con ámbito (persona, empresa, equipo) y la búsqueda de FU-48. **Control.** `localStorage` solo dentro del almacén.

### FU-53 · Baja · Sobrante — Código que no llama nadie

**Dónde.** `herramientas/sin-uso.mjs`: en la API, 34 exportaciones que nadie nombra (`common/loggers/json.logger.ts:4`, `account-enums.ts:43` y `:51`, `auth-response.dto.ts:13`…) y 32 que solo nombran las pruebas; en el cliente, `invoice-status.ts:39`, `color.ts:114`, `localization.service.ts:12`, `date-range-presets.ts:98`, `user-agent.util.ts:1` y `session.service.ts:29`.

**Daño.** Es la copia que alguien encuentra y vuelve a usar.

**Corrección.** Se borra; lo que solo usan las pruebas, a su carpeta. **Control.** `verify:unused-exports`, con techo que solo baja.

## Hallado al corregir

### FU-54 · Alta · Contradicción — El saldo de un documento lo calcula cada operación a su manera

**Dónde.** `api/customers/customer-payments.service.ts:338` y `:648`, `api/invoices/invoices.service.ts:2076`, `:2088` y `:2334`, `api/invoices/services/invoice-rejection.service.ts:212` y `:286`, `api/accounts-payable/accounts-payable.service.ts:1184`, `:1722` y `:2202`, `vendor-payments.service.ts:167`, `vendor-debit-notes.service.ts:384`.

**Qué hacen.** Nadie calcula el saldo: cada operación suma o resta su parte al que encuentra. Al deshacer una, el resultado depende de lo que hubiera pasado en medio.

| Lo que pasa | Saldo que quedaba | Saldo correcto |
|---|---|---|
| Factura de 1,000 cobrada; se acredita con una nota de 300; el cheque rebota | **1,000** | 700 |
| Factura anulada; después se anula su recibo | **vuelve a deberse** | 0 |
| Factura con 100 de retención; la DGII rechaza su nota de crédito | **400** | 500 |
| Factura de proveedor con una nota de débito, sin ningún pago | «Pagada en parte» | «Abierta» |

**Daño.** Se le reclama al cliente dinero que no debe, o se deja de reclamar el que sí. El mayor queda bien, así que el auxiliar y el mayor dejan de cuadrar.

**Única fuente.** Una función por lado que calcule el saldo desde los hechos: lo que se pidió, menos los recibos vigentes, menos las notas vigentes.

**Control.** Nadie más puede asignar un saldo (`verify:single-source`).

### FU-55 · Media · Contradicción — Los cobros, los pagos y el libro mayor guardan centavos de monedas que no los tienen

**Dónde.** `roundAmount` y `convert` redondean a dos decimales si nadie dice otra cosa, y casi nadie lo dice: 594 llamadas a `roundAmount` en el servidor, 247 fuera de Contabilidad. Una factura en dólares de una empresa que lleva sus libros en pesos chilenos guarda su total en libros con los decimales del peso (`api/invoices/invoices.service.ts:1234`); el asiento de esa misma factura lo convierte con dos (`api/journal-entries/journal-entries.service.ts:558`), y su cobro también (`api/customers/customer-payments.service.ts:314`).

**Prueba.** 10.33 dólares a 950.5: la factura dice 9,819 y el asiento, 9,818.67.

**Daño.** En Chile y Paraguay el auxiliar de clientes y el mayor no cuadran al peso, y un estado de cuenta puede enseñar centavos que no existen. En la web, las pantallas de cobro, pago y nota de débito suman igual (`customer-receipts/form/form.page.ts:267`, `accounts-payable/payment/payment.page.ts:219`, `debit-notes/debit-note-form.page.ts:103`).

**Única fuente.** `currency.ts`, en `@virtex/shared/money`: `roundToCurrency` y `convertToCurrency`, con la moneda del documento o la de los libros. **Corrección.** A la vez que FU-17, que tiene la misma pregunta para el valor de las existencias. El asiento lo convierte Contabilidad: hay que hacerlo de acuerdo con esa sesión. **Control.** Que redondear un importe sin decir su moneda no compile.
