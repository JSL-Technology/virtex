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

**Única fuente.** `roundQuantity` y su escala, exportadas desde `@virtex/shared/money`. **Control.** El verificador de redondeos ya existe: se amplía a las cantidades y al cliente. (El activo fijo lo corrige la sesión de Contabilidad.)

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

**Única fuente.** `stock_movements`. **Corrección.** Un control de cuadre en el trabajo nocturno, con su métrica y su alerta, y la base que no deja escribir la suma fuera del libro.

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
