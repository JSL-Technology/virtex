# Acciones que se ofrecen sin tener el permiso

Generado por `herramientas/acciones_sin_permiso.py` a partir de la medición de `herramientas/acciones_vs_permisos.mjs` (no se escribe a mano). El análisis está en [V-06](../09-auditoria-visual.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar).

**Es la medición de la auditoría, y se conserva como el «antes».** Todas están corregidas menos las de Contabilidad ([registro](../10-registro-de-correcciones.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar)). El estado de hoy lo da `npm run verify:screen-permissions -- --report`.

El servidor rechaza todas estas acciones cuando falta el permiso: **no es un agujero de seguridad**. Es una pantalla que promete lo que no va a cumplir.

| Medida | Valor |
|---|---|
| Rutas de la API leídas | 939 |
| Pantallas y secciones analizadas | 204 |
| Acciones que exigen un permiso distinto del de la pantalla | 582 |
| — ya protegidas en la pantalla | 233 |
| — **ofrecidas sin tener el permiso** | **166** en 57 pantallas |
| De ellas, a la vista nada más entrar | 150: 100 escriben y 50 abren una pantalla que se le va a negar |
| De ellas, dentro de un diálogo o editor que ya se ofrecía sin permiso | 16 |
| Guardas que preguntan por un permiso distinto del que exige la API | 20 |

El resto de las que exigen permiso vive en pantallas o diálogos a los que solo llega quien lo tiene.

Rutas del cliente relativas a `apps/core/client-web/src/app/`; rutas de la API relativas a `apps/backend/api/src/app/`.

## Por área

| Área | Acciones | Pantallas |
|---|---|---|
| Mi trabajo | 2 | 1 |
| Ventas | 34 | 8 |
| Compras | 28 | 8 |
| Inventario | 15 | 7 |
| Tesorería | 16 | 3 |
| Contabilidad | 21 | 15 |
| RR.HH. y nómina | 15 | 4 |
| Análisis | 1 | 1 |
| Ajustes | 34 | 10 |

En Contabilidad son 21 porque aquí se cuenta cada sitio: el [anexo de ese módulo](acciones-de-contabilidad.md) junta en una fila los dos enlaces «Ver factura» de la ficha del activo, y suma 20.

## Mi trabajo

**Inicio** · `/overview` · se abre con cualquier sesión

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Registrar cobro | `accounts_receivable:collect` | `features/overview/overview.page.html:162` | al abrir `/customer-receipts/new` |
| Enlace a `/inventory/products/…/edit` | `products:edit` | `features/dashboard/widgets/low-stock-products/low-stock-products.html:10` | al abrir `/inventory/products/:id/edit` |

## Ventas

**Facturas** · `/invoices` · se abre con `invoices:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Registrar cobro | `accounts_receivable:collect` | `features/invoices/list/list.page.html:104` | al abrir `/customer-receipts/new` |

**Factura** · `/invoices/:id` · se abre con `invoices:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Registrar cobro | `accounts_receivable:collect` | `features/invoices/detail/detail.page.html:22` | al abrir `/customer-receipts/new` |
| Copiar de | `invoices:edit` | `features/invoices/detail/detail.page.html:22` | al abrir `/invoices/:id/edit` |
| Copiar a | `invoices:create` | `features/invoices/detail/detail.page.html:22` | al abrir `/invoices/new` |
| Emitir comprobante | `invoices:create` | `features/invoices/detail/detail.page.html:423` | `invoices/invoices.controller.ts:117` |
| Eliminar borrador | `invoices:edit` | `features/invoices/detail/detail.page.html:432` | `invoices/invoices.controller.ts:155` |
| Reemitir corregido | `invoices:create` | `features/invoices/detail/detail.page.html:503` | `invoices/invoices.controller.ts:271` |
| Anular por rechazo | `invoices:void` | `features/invoices/detail/detail.page.html:507` | `invoices/invoices.controller.ts:285` |
| Reemitir corregido (dentro de un editor) | `invoices:create` | `features/invoices/detail/detail.page.html:539` | `invoices/invoices.controller.ts:271` |
| Entregar de nuevo | `invoices:create` | `features/invoices/detail/detail.page.html:590` | `einvoicing/regimes/do/dgii-counterparty-delivery.controller.ts:45` |
| `retrySubmission()` | `invoices:create` | `features/invoices/detail/detail.page.html:601` | `einvoicing/einvoicing.controller.ts:122` |
| Registrar Track ID | `taxes:edit` | `features/invoices/detail/detail.page.html:613` | `einvoicing/fiscal-regime-settings.controller.ts:134` |
| Autorizar reenvío | `taxes:edit` | `features/invoices/detail/detail.page.html:616` | `einvoicing/fiscal-regime-settings.controller.ts:118` |
| Emitir (dentro de un editor) | `invoices:create` | `features/invoices/detail/detail.page.html:659` | `invoices/invoices.controller.ts:132` |
| Redactar con IA (dentro de un editor) | `invoices:view + ai_copilot:use` | `features/invoices/components/invoice-email-dialog/invoice-email-dialog.component.html:42` | `invoices/invoices.controller.ts:375` |

**Cotización** · `/quotes/:id/edit` · se abre con `invoices:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `invoices:create` | `features/sales/quotes/form/quote-form.page.html:1` | `sales/controllers/quotes.controller.ts:34` |
| Marcar como enviada | `invoices:create` | `features/sales/quotes/form/quote-form.page.html:154` | `sales/controllers/quotes.controller.ts:71` |
| Aceptada por el cliente | `invoices:create` | `features/sales/quotes/form/quote-form.page.html:157` | `sales/controllers/quotes.controller.ts:78` |
| Convertir en factura | `invoices:create` | `features/sales/quotes/form/quote-form.page.html:160` | `sales/controllers/quotes.controller.ts:114` |
| Rechazada por el cliente | `invoices:create` | `features/sales/quotes/form/quote-form.page.html:163` | `sales/controllers/quotes.controller.ts:85` |
| Cancelar cotización | `invoices:create` | `features/sales/quotes/form/quote-form.page.html:166` | `sales/controllers/quotes.controller.ts:96` |
| Duplicar | `invoices:create` | `features/sales/quotes/form/quote-form.page.html:169` | `sales/controllers/quotes.controller.ts:107` |

**Cobranza** · `/collections` · se abre con `collections:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/invoices/…` | `invoices:view` | `features/sales/collections/collections.page.html:88` | al abrir `/invoices/:id` |

**Clientes** · `/contacts/customers` · se abre con `customers:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/contacts/customers/…/edit` | `customers:edit` | `features/contacts/customers/customers.page.html:30` | al abrir `/contacts/customers/:id/edit` |
| Editar | `customers:edit` | `features/contacts/customers/customers.page.html:62` | al abrir `/contacts/customers/:id/edit` |
| Eliminar | `customers:delete`, `customers:edit` | `features/contacts/customers/customers.page.html:70` | `customers/customers.controller.ts:91` |

**Listas de precios** · `/masters/price-lists` · se abre con `price_lists:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/masters/price-lists/…/edit` | `price_lists:edit` | `features/masters/price-lists/price-lists.page.html:30` | al abrir `/masters/price-lists/:id/edit` |
| Editar | `price_lists:edit` | `features/masters/price-lists/price-lists.page.html:46` | al abrir `/masters/price-lists/:id/edit` |
| Eliminar | `price_lists:delete` | `features/masters/price-lists/price-lists.page.html:53` | `price-lists/price-lists.controller.ts:76` |

**Punto de venta** · `/sales/pos` · se abre con `pos:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Tickets de punto de venta | `invoices:view` | `features/sales/pos-launcher/pos-launcher.page.ts:37` | al abrir `/sales/history` |

**Editar factura** · `/invoices/:id/edit` · se abre con `invoices:edit`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Registrar estados | `taxes:view` | `features/invoices/new/new.page.html:319` | al abrir `/masters/taxes` |
| Configurar impuestos | `taxes:view` | `features/invoices/new/new.page.html:322` | al abrir `/masters/taxes` |
| Solo lo imprescindible para poder facturarle. El resto de la ficha se  | `customers:create` | `features/contacts/customer-quick-create/customer-quick-create.component.html:13` | `customers/customers.controller.ts:36` |
| Guardar cliente | `customers:create` | `features/contacts/customer-quick-create/customer-quick-create.component.html:73` | `customers/customers.controller.ts:36` |

## Compras

**Facturas** · `/accounts-payable` · se abre con `accounts_payable:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Crear factura | `accounts_payable:create` | `features/accounts-payable/list/list.page.html:30` | al abrir `/accounts-payable/new` |

**Factura de proveedor** · `/accounts-payable/:id` · se abre con `accounts_payable:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Editar | `accounts_payable:edit` | `features/accounts-payable/detail/detail.page.html:15` | al abrir `/accounts-payable/:id/edit` |
| Enviar a aprobación | `accounts_payable:approve` | `features/accounts-payable/detail/detail.page.html:21` | `accounts-payable/accounts-payable.controller.ts:158` |
| Anular | `accounts_payable:void` | `features/accounts-payable/detail/detail.page.html:49` | `accounts-payable/accounts-payable.controller.ts:211` |

**Proveedores** · `/contacts/suppliers` · se abre con `suppliers:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/contacts/suppliers/…/edit` | `suppliers:edit` | `features/contacts/suppliers/suppliers.page.html:29` | al abrir `/contacts/suppliers/:id/edit` |
| Editar | `suppliers:edit` | `features/contacts/suppliers/suppliers.page.html:51` | al abrir `/contacts/suppliers/:id/edit` |
| Eliminar | `suppliers:delete` | `features/contacts/suppliers/suppliers.page.html:58` | `suppliers/suppliers.controller.ts:79` |

**Orden de compra** · `/purchasing/orders/:id/edit` · se abre con `procurement:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `procurement:manage` | `features/purchasing/orders/form/form.page.html:1` | `procurement/purchase-orders.controller.ts:92` |
| Enviar a aprobación | `procurement:manage` | `features/purchasing/orders/form/form.page.html:196` | `procurement/purchase-orders.controller.ts:103` |
| Aprobar | `procurement:approve` | `features/purchasing/orders/form/form.page.html:201` | `procurement/purchase-orders.controller.ts:110` |
| Rechazar | `procurement:approve` | `features/purchasing/orders/form/form.page.html:204` | `procurement/purchase-orders.controller.ts:118` |
| Marcar como enviada al proveedor | `procurement:manage` | `features/purchasing/orders/form/form.page.html:209` | `procurement/purchase-orders.controller.ts:137` |
| Registrar recepción | `procurement:manage` | `features/purchasing/orders/form/form.page.html:214` | al abrir `/purchasing/receipts/new` |
| Crear factura de proveedor | `accounts_payable:create` | `features/purchasing/orders/form/form.page.html:219` | al abrir `/accounts-payable/new` |
| Cerrar saldo pendiente | `procurement:approve` | `features/purchasing/orders/form/form.page.html:224` | `procurement/purchase-orders.controller.ts:169` |
| Cancelar orden | `procurement:approve` | `features/purchasing/orders/form/form.page.html:229` | `procurement/purchase-orders.controller.ts:180` |
| Rechazar y devolver a borrador (dentro de un editor) | `procurement:approve` | `features/purchasing/orders/form/form.page.html:280` | `procurement/purchase-orders.controller.ts:118` |
| Confirmar cancelación (dentro de un editor) | `procurement:approve` | `features/purchasing/orders/form/form.page.html:301` | `procurement/purchase-orders.controller.ts:180` |

**Recepción de mercancía** · `/purchasing/receipts/:id` · se abre con `procurement:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/inventory/lots/…` | `inventory:view_stock` | `features/purchasing/receipts/receipt.page.html:106` | al abrir `/inventory/lots/:id` |

**Requisición** · `/purchasing/requisitions/:id/edit` · se abre con `procurement:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `procurement:manage` | `features/purchasing/requisitions/form/form.page.html:1` | `procurement/procurement.controller.ts:60` |
| Enviar a aprobación | `procurement:manage` | `features/purchasing/requisitions/form/form.page.html:137` | `procurement/procurement.controller.ts:71` |
| Convertir en orden de compra | `procurement:manage` | `features/purchasing/requisitions/form/form.page.html:156` | `procurement/purchase-orders.controller.ts:77` |
| Aprobar | `procurement:approve` | `features/purchasing/requisitions/form/form.page.html:161` | `procurement/procurement.controller.ts:78` |
| Rechazar | `procurement:approve` | `features/purchasing/requisitions/form/form.page.html:164` | `procurement/procurement.controller.ts:85` |
| Devolver a borrador | `procurement:manage` | `features/purchasing/requisitions/form/form.page.html:169` | `procurement/procurement.controller.ts:96` |
| Confirmar rechazo (dentro de un editor) | `procurement:approve` | `features/purchasing/requisitions/form/form.page.html:183` | `procurement/procurement.controller.ts:85` |

**Editar factura de proveedor** · `/accounts-payable/:id/edit` · se abre con `accounts_payable:edit`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Registrar proveedor | `suppliers:create` | `features/accounts-payable/form/form.page.html:69` | al abrir `/contacts/suppliers/new` |

**Nueva recepción** · `/purchasing/receipts/new` · se abre con `procurement:manage`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/inventory/lots/…` | `inventory:view_stock` | `features/inventory/lots/lot-lines-editor.component.html:53` | al abrir `/inventory/lots/:id` |

## Inventario

**Productos** · `/inventory/products` · se abre con `products:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/inventory/products/…/edit` | `products:edit` | `features/inventory/products/products.page.html:74` | al abrir `/inventory/products/:id/edit` |

**Predicciones de demanda** · `/inventory/predictions` · se abre con `ai_forecasts:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/inventory/movements` | `inventory:view_stock` | `features/ai/predictions/predictions.page.html:180` | al abrir `/inventory/movements` |

**Categorías** · `/inventory/categories` · se abre con `products:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Nueva categoría | `products:edit` | `features/inventory/categories/categories.page.html:10` | `inventory/product-categories.controller.ts:55` |
| Guardar (dentro de un editor) | `products:edit` | `features/inventory/categories/categories.page.html:69` | `inventory/product-categories.controller.ts:61` |
| Editar | `products:edit` | `features/inventory/categories/categories.page.html:104` | `inventory/product-categories.controller.ts:61` |
| Retirar | `products:edit` | `features/inventory/categories/categories.page.html:113` | `inventory/product-categories.controller.ts:61` |
| Eliminar | `products:edit` | `features/inventory/categories/categories.page.html:126` | `inventory/product-categories.controller.ts:72` |
| Guardar (dentro de un editor) | `products:edit` | `features/inventory/categories/categories.page.html:169` | `inventory/product-categories.controller.ts:55` |

**Editar producto** · `/inventory/products/:id/edit` · se abre con `products:edit`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Ver lotes y series | `inventory:view_stock` | `features/inventory/product-form/product-form.page.html:360` | al abrir `/inventory/lots` |

**Lote** · `/inventory/lots/:id` · se abre con `inventory:view_stock`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/inventory/products/…/edit` | `products:edit` | `features/inventory/lots/lot.page.html:68` | al abrir `/inventory/products/:id/edit` |
| Enlace a `/contacts/customers/…/edit` | `customers:edit` | `features/inventory/lots/lot.page.html:162` | al abrir `/contacts/customers/:id/edit` |

**Transferencia de inventario** · `/inventory/transfers/:id` · se abre con `inventory:view_stock`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `inventory:transfer` | `features/inventory/transfers/transfer-form.page.html:1` | `inventory/stock.controller.ts:147` |
| Contabilizar | `inventory:transfer` | `features/inventory/transfers/transfer-form.page.html:118` | `inventory/stock.controller.ts:157` |
| Anular | `inventory:transfer` | `features/inventory/transfers/transfer-form.page.html:119` | `inventory/stock.controller.ts:163` |

**Unidades de medida** · `/masters/units-of-measure` · se abre con `units_of_measure:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| `saveRatio(unit)` | `units_of_measure:manage` | `features/masters/units-of-measure/units-of-measure.page.html:84` | `units-of-measure/units-of-measure.controller.ts:36` |

## Tesorería

**Tablero** · `/accounting/treasury` · se abre con `treasury:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Nueva cuenta bancaria | `treasury:manage_accounts` | `features/accounting/treasury/treasury.page.html:13` | al abrir `/accounting/treasury/bank-accounts/new` |
| Enlace a `/accounting/treasury/bank-accounts/…/edit` | `treasury:manage_accounts` | `features/accounting/treasury/treasury.page.html:49` | al abrir `/accounting/treasury/bank-accounts/:id/edit` |

**Conciliación — manual** · `/accounting/reconciliation` · se abre con `reconciliation:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Importar estado de cuenta | `reconciliation:import` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:5` | al abrir `/accounting/reconciliation/import` |
| `applySafe()` | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:11` | `reconciliation/reconciliation.controller.ts:149` |
| Deshacer automáticas | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:17` | `reconciliation/reconciliation.controller.ts:112` |
| Aplicar reglas | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:23` | `reconciliation/reconciliation.controller.ts:306` |
| Reabrir | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:28` | `reconciliation/reconciliation.controller.ts:334` |
| Cerrar conciliación | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:33` | `reconciliation/reconciliation.controller.ts:317` |
| Reanudar | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:133` | `reconciliation/reconciliation.controller.ts:100` |
| Contabilizar | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:255` | `reconciliation/reconciliation.controller.ts:127` |
| Conciliar | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:259` | `reconciliation/reconciliation.controller.ts:356` |
| Deshacer | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:264` | `reconciliation/reconciliation.controller.ts:364` |
| Conciliar (dentro de un editor) | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:333` | `reconciliation/reconciliation.controller.ts:356` |
| Preguntar al asistente (dentro de un editor) | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:343` | `reconciliation/reconciliation.controller.ts:161` |
| Apartar (dentro de un editor) | `reconciliation:match` | `features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.html:358` | `reconciliation/reconciliation.controller.ts:375` |

**Bancos** · `/masters/banks` · se abre con `treasury:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/masters/banks/…/edit` | `treasury:manage_accounts` | `features/masters/banks/banks.page.html:56` | al abrir `/masters/banks/:id/edit` |

## Contabilidad

**Plan de cuentas** · `/accounting/chart-of-accounts` · se abre con `coa:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/accounting/general-ledger/…` | `accounting:view` | `features/accounting/chart-of-accounts/chart-of-accounts.page.html:123` | al abrir `/accounting/general-ledger/:accountId` |
| `goToAccountForm(account.id)` | `coa:edit`, `coa:create` | `features/accounting/chart-of-accounts/chart-of-accounts.page.html:147` | al abrir `/accounting/chart-of-accounts/:id/edit`, `/accounting/chart-of-accounts/new` |

**Asientos** · `/accounting/journal-entries` · se abre con `journal_entries:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Sin numerar | `journal_entries:edit` | `features/accounting/journal-entries/journal-entries.page.html:37` | al abrir `/accounting/journal-entries/:id/edit` |
| Más acciones | `journal_entries:edit` | `features/accounting/journal-entries/journal-entries.page.html:50` | al abrir `/accounting/journal-entries/:id/edit` |

**Libro: diario** · `/accounting/daily-journal` · se abre con `journal_entries:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Sin numerar | `journal_entries:edit` | `features/accounting/daily-journal/daily-journal.page.html:82` | al abrir `/accounting/journal-entries/:id/edit` |

**Asiento recurrente** · `/accounting/recurring-entries/:id` · se abre con `journal_entries:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `journal_entries:edit`, `journal_entries:create` | `features/accounting/recurring/recurring-entry-form.page.html:1` | `journal-entries/recurring-journal-entries.controller.ts:64` |

**Plantilla de asiento** · `/accounting/entry-templates/:id` · se abre con `journal_entries:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `journal_entries:edit`, `journal_entries:create` | `features/accounting/entry-templates/entry-template-form.page.html:1` | `journal-entries/journal-entry-templates.controller.ts:49` |

**Diarios** · `/accounting/journals` · se abre con `journal_entries:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Eliminar | `accounting:manage_ledgers` | `features/accounting/journal-list/journal-list.page.html:45` | `journal-entries/journals.controller.ts:55` |

**Editar diario** · `/accounting/journals/:id/edit` · se abre con `journal_entries:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `accounting:manage_ledgers` | `features/accounting/journal-form/journal-form.page.html:1` | `journal-entries/journals.controller.ts:44` |

**Periodos contables** · `/accounting/periods` · se abre con `accounting:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Cerrar período | `accounting:close_period` | `features/accounting/periods/periods.page.html:48` | `accounting/accounting.controller.ts:140` |
| Reabrir | `accounting:reopen_period` | `features/accounting/periods/periods.page.html:65` | `accounting/accounting.controller.ts:165` |

**Ejecutar depreciación** · `/accounting/fixed-assets/depreciation` · se abre con `fixed_assets:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/accounting/fixed-assets/…/edit` | `fixed_assets:manage` | `features/accounting/fixed-assets/depreciation-run.page.html:50` | al abrir `/accounting/fixed-assets/:id/edit` |

**Categorías de activos fijos** · `/accounting/fixed-assets/categories` · se abre con `fixed_assets:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/accounting/fixed-assets/categories/…` | `fixed_assets:manage` | `features/accounting/fixed-assets/fixed-asset-categories.page.html:50` | al abrir `/accounting/fixed-assets/categories/:id` |

**Conciliación registro↔mayor** · `/accounting/fixed-assets/reconciliation` · se abre con `fixed_assets:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/accounts-payable/…` | `accounts_payable:view` | `features/accounting/fixed-assets/fixed-asset-reconciliation.page.html:156` | al abrir `/accounts-payable/:id` |

**Activo fijo** · `/accounting/fixed-assets/:id` · se abre con `fixed_assets:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Ver factura | `accounts_payable:view` | `features/accounting/fixed-assets/fixed-asset.page.html:65` | al abrir `/accounts-payable/:id` |
| Enlace a `/accounting/fixed-assets/categories/…` | `fixed_assets:manage` | `features/accounting/fixed-assets/fixed-asset.page.html:163` | al abrir `/accounting/fixed-assets/categories/:id` |
| Ver factura | `accounts_payable:view` | `features/accounting/fixed-assets/fixed-asset.page.html:300` | al abrir `/accounts-payable/:id` |

**Presupuesto** · `/accounting/budgets/:id` · se abre con `budgets:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `budgets:manage` | `features/accounting/budgets/budget-form.page.html:1` | `budgets/budgets.controller.ts:86` |

**Cierre de período** · `/accounting/closing/checklist` · se abre con `accounting:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Enlace a `/reports/anomalies` | `ai_anomalies:view` | `features/ai/close/close-assistant.component.html:27` | al abrir `/reports/anomalies` |
| Enlace a `/accounts-payable` | `accounts_payable:view` | `features/ai/close/close-assistant.component.html:32` | al abrir `/accounts-payable` |

**Impuestos** · `/masters/taxes` · se abre con `taxes:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Estado | `taxes:create` | `features/masters/taxes/taxes.page.html:49` | `localization/controllers/tax-jurisdictions.controller.ts:50` |

## RR.HH. y nómina

**Nómina** · `/payroll/runs/:id` · se abre con `payroll:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Calcular | `payroll:process` | `features/payroll/runs/detail/detail.page.html:16` | `payroll/payroll.controller.ts:102` |
| Aprobar | `payroll:approve` | `features/payroll/runs/detail/detail.page.html:22` | `payroll/payroll.controller.ts:114` |
| Marcar como pagada | `payroll:pay` | `features/payroll/runs/detail/detail.page.html:28` | `payroll/payroll.controller.ts:126` |
| Anular | `payroll:process` | `features/payroll/runs/detail/detail.page.html:34` | `payroll/payroll.controller.ts:136` |
| Registrar el pago (dentro de un editor) | `payroll:pay` | `features/payroll/runs/detail/detail.page.html:65` | `payroll/payroll.controller.ts:126` |
| Guardar novedades | `payroll:process` | `features/payroll/runs/detail/detail.page.html:127` | `payroll/payroll.controller.ts:152` |

**Empleado** · `/hcm/employees/:id/edit` · se abre con `hcm:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `hcm:manage` | `features/hcm/employees/form/form.page.html:1` | `hcm/hcm.controller.ts:166` |
| Guardar (dentro de un editor) | `payroll:edit_compensation` | `features/hcm/employees/form/form.page.html:223` | `hcm/hcm.controller.ts:202` |
| Registrar un cambio salarial | `payroll:edit_compensation` | `features/hcm/employees/form/form.page.html:233` | `hcm/hcm.controller.ts:202` |
| Calcular | `payroll:process` | `features/hcm/employees/form/form.page.html:250` | `payroll/payroll.controller.ts:224` |

**Departamentos** · `/hcm/departments` · se abre con `hcm:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar (dentro de un editor) | `hcm:manage` | `features/hcm/departments/departments.page.html:54` | `hcm/hcm.controller.ts:235` |
| Editar | `hcm:manage` | `features/hcm/departments/departments.page.html:69` | `hcm/hcm.controller.ts:235` |
| Eliminar | `hcm:manage` | `features/hcm/departments/departments.page.html:73` | `hcm/hcm.controller.ts:246` |

**Conceptos** · `/payroll/concepts` · se abre con `payroll:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Editar | `payroll:manage` | `features/payroll/concepts/concepts.page.html:115` | `payroll/payroll.controller.ts:204` |
| Eliminar | `payroll:manage` | `features/payroll/concepts/concepts.page.html:119` | `payroll/payroll.controller.ts:215` |

## Análisis

**Hoja de datos** · `/datasheets/:id` · se abre con `datasheets:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar | `datasheets:manage` | `features/datasheets/pages/datasheet-editor/datasheet-editor.page.ts:35` | `datasheets/controllers/datasheets.controller.ts:95` |

## Ajustes

**Plan y facturación** · `#settings/billing` · se abre con `billing:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Cambiar método de pago | `billing:manage` | `features/settings/billing/billing.page.html:75` | `payment/payment.controller.ts:174` |
| Agregar método de pago | `billing:manage` | `features/settings/billing/billing.page.html:86` | `payment/payment.controller.ts:174` |
| Plan actual | `billing:manage` | `features/settings/billing/billing.page.html:171` | `payment/payment.controller.ts:60` |
| Redirigiendo... (dentro de un editor) | `billing:manage` | `features/settings/billing/billing.page.html:223` | `payment/payment.controller.ts:60` |

**Facturación electrónica** · `#settings/einvoicing-regime` · se abre con `taxes:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Reanudar envíos | `taxes:edit` | `features/settings/fiscal/shared/authority-conduct-card.component.html:24` | `einvoicing/fiscal-regime-settings.controller.ts:209` |
| `retry(row)` | `invoices:edit` | `features/settings/fiscal/shared/authority-conduct-card.component.html:80` | `einvoicing/fiscal-regime-settings.controller.ts:95` |
| Registrar Track ID | `taxes:edit` | `features/settings/fiscal/shared/authority-conduct-card.component.html:87` | `einvoicing/fiscal-regime-settings.controller.ts:134` |
| Autorizar reenvío | `taxes:edit` | `features/settings/fiscal/shared/authority-conduct-card.component.html:90` | `einvoicing/fiscal-regime-settings.controller.ts:118` |
| Establecimiento | `taxes:edit` | `features/settings/finance/einvoicing-regime/einvoicing-regime.page.html:31` | `einvoicing/fiscal-regime-settings.controller.ts:154` |
| Dirección de envío | `taxes:edit` | `features/settings/finance/einvoicing-regime/einvoicing-regime.page.html:107` | `einvoicing/fiscal-regime-settings.controller.ts:74` |
| Quitar la credencial | `taxes:edit` | `features/settings/finance/einvoicing-regime/einvoicing-regime.page.html:141` | `einvoicing/fiscal-regime-settings.controller.ts:74` |
| Cancelar | `taxes:create` | `features/settings/fiscal/shared/fiscal-ranges-card.component.html:9` | `einvoicing/fiscal-regime-settings.controller.ts:237` |
| Tipo de documento (dentro de un editor) | `taxes:create` | `features/settings/fiscal/shared/fiscal-ranges-card.component.html:17` | `einvoicing/fiscal-regime-settings.controller.ts:237` |
| Retirar | `taxes:edit` | `features/settings/fiscal/shared/fiscal-ranges-card.component.html:118` | `einvoicing/fiscal-regime-settings.controller.ts:253` |
| Reactivar | `taxes:edit` | `features/settings/fiscal/shared/fiscal-ranges-card.component.html:122` | `einvoicing/fiscal-regime-settings.controller.ts:253` |
| Alias | `settings:edit_company` | `features/settings/fiscal/shared/signing-certificate-card.component.html:15` | `einvoicing/einvoicing.controller.ts:63` |
| Desactivar | `settings:edit_company` | `features/settings/fiscal/shared/signing-certificate-card.component.html:85` | `einvoicing/einvoicing.controller.ts:87` |

**Retenciones** · `#settings/withholding-regimes` · se abre con `taxes:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Eliminar | `taxes:delete` | `features/settings/finance/withholding-regimes/withholding-regimes.page.html:102` | `localization/controllers/withholding-regimes.controller.ts:94` |

**Jurisdicciones fiscales** · `#settings/tax-jurisdictions` · se abre con `taxes:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Eliminar | `taxes:delete` | `features/settings/finance/tax-jurisdictions/tax-jurisdictions.page.html:128` | `localization/controllers/tax-jurisdictions.controller.ts:67` |

**Usuarios** · `#settings/users` · se abre con `users:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Guardar cambios | `users:edit`, `users:create` | `features/settings/user-management/user-management.page.html:210` | `users/users.controller.ts:242` |
| Eliminar permanentemente | `users:delete` | `features/settings/user-management/user-management.page.html:230` | `users/users.controller.ts:264` |
| Reenviar invitación | `users:create` | `features/settings/user-management/user-management.page.html:239` | `users/users.controller.ts:80` |
| Resetear contraseña | `users:password_reset` | `features/settings/user-management/user-management.page.html:242` | `users/users.controller.ts:296` |
| Forzar cierre de sesión | `users:force_logout` | `features/settings/user-management/user-management.page.html:245` | `users/users.controller.ts:323` |
| Bloquear y cerrar sesión | `users:manage_status` | `features/settings/user-management/user-management.page.html:246` | `users/users.controller.ts:353` |

**Extensiones** · `#settings/extensions` · se abre con `extensions:view`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Ejecutar | `extensions:execute` | `features/extensions/extensions.page.html:154` | `extensions/extensions.controller.ts:110` |

**Cuentas predeterminadas** · `#settings/default-accounts` · se abre con `settings:edit_company`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Catálogo de cuentas | `coa:view` | `features/settings/finance/default-accounts/default-accounts.page.ts:30` | al abrir `/accounting/chart-of-accounts` |

**Políticas contables** · `#settings/accounting-policies` · se abre con `settings:edit_company`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Monedas | `currencies:view` | `features/settings/finance/accounting-policies/accounting-policies.page.ts:31` | al abrir `/masters/currencies` |
| Tasas de impuesto | `taxes:view` | `features/settings/finance/accounting-policies/accounting-policies.page.ts:32` | al abrir `/masters/taxes` |
| Períodos contables | `accounting:view` | `features/settings/finance/accounting-policies/accounting-policies.page.ts:33` | al abrir `/accounting/periods` |

**Aprobaciones** · `#settings/approvals` · se abre con `workflows:manage`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Ir a Flujos de trabajo | `workflow_engine:view` | `features/settings/operations/approvals/approvals.page.html:11` | al abrir `/workflows` |

**Integraciones** · `#settings/integrations` · se abre con `settings:edit_company`

| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |
|---|---|---|---|
| Cambiar dirección | `inbound_mail:manage` | `features/inbound-mail/inbound-mailboxes-panel.component.html:27` | `inbound-mail/inbound-mail.controller.ts:97` |
| Guardar remitentes | `inbound_mail:manage` | `features/inbound-mail/inbound-mailboxes-panel.component.html:39` | `inbound-mail/inbound-mail.controller.ts:105` |
| Crear dirección | `inbound_mail:manage` | `features/inbound-mail/inbound-mailboxes-panel.component.html:44` | `inbound-mail/inbound-mail.controller.ts:97` |

## Guardas que preguntan por otro permiso

La pantalla sí esconde la acción, pero mira un permiso distinto del que exige la API. Falla en los dos sentidos: se ofrece a quien no puede y se esconde a quien sí.

| Pantalla | Acción | La pantalla mira | La API exige |
|---|---|---|---|
| Costos de importación | Añadir tipo | `procurement:manage` | `wms:manage` |
| Parámetros de ley | Nueva tasa | `platform:payroll:statutory_manage` | `payroll:parameters_manage + platform:payroll:statutory_manage` |
| Parámetros de ley | Sustituir | `platform:payroll:statutory_manage` | `payroll:parameters_manage + platform:payroll:statutory_manage` |
| Parámetros de ley | Nuevo valor | `platform:payroll:statutory_manage` | `payroll:parameters_manage + platform:payroll:statutory_manage` |
| Parámetros de ley | Sustituir | `platform:payroll:statutory_manage` | `payroll:parameters_manage + platform:payroll:statutory_manage` |
| Cobranza | Redactar con el asistente | `collections:act` | `collections:act + accounts_receivable:view` |
| Cobranza | Descartar borrador | `collections:act` | `collections:act + accounts_receivable:view` |
| Cobranza | Guardar borrador | `collections:act` | `collections:act + accounts_receivable:view` |
| Cobranza | Enviar recordatorio | `collections:act` | `collections:act + accounts_receivable:view` |
| Cobranza | Registrar | `collections:act` | `collections:act + accounts_receivable:view` |
| Comprobantes fiscales | Tipo de documento | `taxes:edit` | `taxes:create` |
| Comprobantes fiscales | Alias | `taxes:edit` | `settings:edit_company` |
| Comprobantes fiscales | Desactivar | `taxes:edit` | `settings:edit_company` |
| Comprobantes fiscales | `retry(row)` | `taxes:edit` | `invoices:edit` |
| Retenciones | Cancelar | `taxes:edit` | `taxes:create` |
| Jurisdicciones fiscales | Cancelar | `taxes:edit` | `taxes:create` |
| Inteligencia artificial | Ejecutar ahora | `procurement:manage` | `ai_agents:manage + procurement:manage` |
| Extensiones | Revocar | `platform:extensions:revoke` | `extensions:manage + platform:extensions:revoke` |
| Extensiones | Nombre | `platform:extensions:publish` | `extensions:manage + platform:extensions:publish` |
| Marca de la empresa | Volver a automático | `settings:edit_branding` | `settings:edit_company` |

## Pantallas que leen con el permiso de otro módulo

Al abrirlas piden datos que exigen un permiso que esa pantalla no exige: 54 pantallas y 74 lecturas. Con solo el permiso de la pantalla, el dato llega vacío o la pantalla falla ([V-20](../09-auditoria-visual.md#v-20-pantallas-que-necesitan-el-permiso-de-otro-módulo)).

| Pantalla | Se abre con | Además pide |
|---|---|---|
| Pagos a proveedores (`/accounts-payable/payments`) | `accounts_payable:view` | `GET /treasury/bank-accounts` → `treasury:view` |
| Factura de proveedor (`/accounts-payable/:id`) | `accounts_payable:view` | `GET /fixed-assets/capitalization-sources` → `fixed_assets:view` |
| Recepciones (`/purchasing/receipts`) | `procurement:view` | `GET /wms/warehouses` → `wms:view` |
| Costos de importación (`/purchasing/landed-costs`) | `procurement:view` | `GET /wms/landed-costs` → `wms:view` |
| Recepción de mercancía (`/purchasing/receipts/:id`) | `procurement:view` | `GET /wms/warehouses` → `wms:view` |
| Antigüedad de saldos (`/reports/aging/payables`) | `accounts_payable:view` | `GET /customer-payments/aging` → `accounts_receivable:view` |
| Libro: diario (`/accounting/daily-journal`) | `journal_entries:view` | `GET /chart-of-accounts` → `coa:view` |
| Mayor de terceros (`/accounting/partner-ledger`) | `accounting:view` | `GET /customers/:id/statement` → `accounts_receivable:view`; `GET /suppliers/:id/statement` → `accounts_payable:view` |
| Mayor de terceros (`/accounting/subsidiary-ledgers`) | `accounting:view` | `GET /customers/:id/statement` → `accounts_receivable:view`; `GET /suppliers/:id/statement` → `accounts_payable:view` |
| Asiento recurrente (`/accounting/recurring-entries/:id`) | `journal_entries:view` | `GET /dimensions` → `dimensions:view` |
| Plantilla de asiento (`/accounting/entry-templates/:id`) | `journal_entries:view` | `GET /dimensions` → `dimensions:view` |
| Condiciones de pago (`/masters/payment-terms`) | `treasury:view` | `GET /customers` → `customers:view` |
| Predicciones de demanda (`/inventory/predictions`) | `ai_forecasts:view` | `GET /wms/warehouses` → `wms:view` |
| Nómina (`/payroll/runs/:id`) | `payroll:view` | `GET /payroll/runs/:id/inputs` → `payroll:process`; `GET /hcm/employees` → `hcm:view` |
| Empleado (`/hcm/employees/:id/edit`) | `hcm:view` | `GET /hcm/employees/:id/compensation` → `payroll:view_compensation` |
| Conciliación — manual (`/accounting/reconciliation`) | `reconciliation:view` | `GET /treasury/bank-accounts` → `treasury:view` |
| Cotización (`/quotes/:id/edit`) | `invoices:view` | `GET /inventory/:id/units` → `products:view` |
| Cobranza (`/collections`) | `collections:view` | `GET /collections/worklist` → `collections:view + accounts_receivable:view`; `GET /collections/invoices/:invoiceId/activities` → `collections:view + accounts_receivable:view` |
| Recibos (`/customer-receipts`) | `accounts_receivable:view` | `GET /customers` → `customers:view` |
| Tickets de punto de venta (`/sales/history`) | `invoices:view` | `GET /pos/sales` → `pos:view` |
| Antigüedad de saldos (`/reports/aging/receivables`) | `accounts_receivable:view` | `GET /accounts-payable/aging` → `accounts_payable:view` |
| Flujos de trabajo (`/workflows/:id/edit`) | `workflow_engine:view` | `GET /workflow-engine/assignees` → `workflow_engine:design` |
| Sucursales (`#settings/branches`) | `branches:view` | `GET /wms/warehouses` → `wms:view` |
| Comprobantes fiscales (`#settings/fiscal`) | `taxes:view` | `GET /invoices/context` → `invoices:view`; `GET /organizations/settings/:section` → `settings:edit_company`; `GET /einvoicing/certificates` → `settings:edit_company`; `GET /einvoicing/regime/submissions/review` → `invoices:view` |
| Facturación electrónica (`#settings/einvoicing-regime`) | `taxes:view` | `GET /invoices/context` → `invoices:view` |
| Usuarios (`#settings/users`) | `users:view` | `GET /roles` → `roles:view` |
| Rentabilidad por producto (`/reports/profitability-by-product`) | `reports:view_sales` | `GET /reports/profitability/by-product` → `reports:view_financial` |
| Rentabilidad por cliente (`/reports/profitability-by-customer`) | `reports:view_sales` | `GET /reports/profitability/by-customer` → `reports:view_financial` |
| Nuevo pago a proveedor (`/accounts-payable/payments/new`) | `accounts_payable:pay` | `GET /treasury/bank-accounts` → `treasury:view`; `GET /treasury/cash-position` → `treasury:view` |
| Editar factura de proveedor (`/accounts-payable/:id/edit`) | `accounts_payable:edit` | `GET /treasury/cash-position` → `treasury:view`; `GET /procurement/orders/:id` → `procurement:view` |
| Nueva recepción (`/purchasing/receipts/new`) | `procurement:manage` | `GET /wms/warehouses` → `wms:view` |
| Editar cuenta (`/accounting/chart-of-accounts/:id/edit`) | `coa:edit` | `GET /organizations/settings/:section` → `settings:edit_company` |
| Editar asiento contable (`/accounting/journal-entries/:id/edit`) | `journal_entries:edit` | `GET /accounting/ledgers` → `accounting:view`; `GET /dimensions` → `dimensions:view`; `GET /dimensions/rules` → `dimensions:view` |
| Ajustes de auditoría (`/accounting/audit-adjustments`) | `audit:view_trail` | `GET /accounting/fiscal-years` → `accounting:view` |
| Nuevo ajuste de auditoría (`/accounting/audit-adjustments/new`) | `audit:propose_adjustment` | `GET /accounting/fiscal-years` → `accounting:view`; `GET /journals` → `journal_entries:view` |
| Ajuste de auditoría (`/accounting/audit-adjustments/:id`) | `audit:view_trail` | `GET /chart-of-accounts/:id` → `coa:view` |
| Balance general (`/reports/financial-statements/balance-sheet`) | `reports:view_financial` | `GET /dimensions` → `dimensions:view` |
| Estado de resultados (`/reports/financial-statements/income-statement`) | `reports:view_financial` | `GET /dimensions` → `dimensions:view` |
| Editar producto (`/inventory/products/:id/edit`) | `products:edit` | `GET /units-of-measure` → `units_of_measure:view`; `GET /wms/warehouses` → `wms:view`; `GET /invoices/context` → `invoices:view` |
| Existencias (`/inventory/stock`) | `inventory:view_stock` | `GET /wms/warehouses` → `wms:view` |
| Kárdex (`/inventory/movements`) | `inventory:view_stock` | `GET /wms/warehouses` → `wms:view` |
| Reservas de existencias (`/inventory/reservations`) | `inventory:view_stock` | `GET /wms/warehouses` → `wms:view` |
| Lotes y series (`/inventory/lots`) | `inventory:view_stock` | `GET /wms/warehouses` → `wms:view` |
| Kárdex (`/inventory/kardex`) | `inventory:view_stock` | `GET /wms/warehouses` → `wms:view` |
| Ajuste de inventario (`/inventory/adjustments/:id`) | `inventory:view_stock` | `GET /wms/warehouses` → `wms:view`; `GET /inventory/:id` → `products:view` |
| Transferencia de inventario (`/inventory/transfers/:id`) | `inventory:view_stock` | `GET /wms/warehouses` → `wms:view` |
| Almacenes (`/masters/warehouses`) | `inventory:view_stock` | `GET /wms/warehouses` → `wms:view` |
| Cuenta bancaria (`/accounting/treasury/bank-accounts/:id/edit`) | `treasury:manage_accounts` | `GET /chart-of-accounts` → `coa:view` |
| Importar estado de cuenta (`/accounting/reconciliation/import`) | `reconciliation:import` | `GET /treasury/bank-accounts` → `treasury:view` |
| Editar factura (`/invoices/:id/edit`) | `invoices:edit` | `GET /inventory/:id/units` → `products:view` |
| Nuevo recibo de cliente (`/customer-receipts/new`) | `accounts_receivable:collect` | `GET /treasury/bank-accounts` → `treasury:view`; `GET /invoices` → `invoices:view`; `GET /invoices/:id` → `invoices:view` |
| Editar cliente (`/contacts/customers/:id/edit`) | `customers:edit` | `GET /price-lists` → `price_lists:view` |
| Aprobaciones (`#settings/approvals`) | `workflows:manage` | `GET /roles` → `roles:view` |
| Integraciones (`#settings/integrations`) | `settings:edit_company` | `GET /extensions/consents` → `extensions:view`; `GET /einvoicing/regime/settings` → `taxes:view`; `GET /inbound-mail/mailboxes` → `inbound_mail:manage`; `GET /mcp/oauth/grants` → `ai_copilot:use` |

## Descartadas tras leerlas

| Pantalla | Llamada | Por qué no cuenta |
|---|---|---|
| `/workflows/:id/edit` | `reload()` | el diseñador entra en solo lectura (readOnly) y no valida ni guarda |
| `/workflows/:id/edit` | `openVersions()` | solo abre el historial; el diseñador está en solo lectura |
| `/workflows/:id/edit` | `openVersion(version.id)` | solo abre una versión; el diseñador está en solo lectura |
| `/overview` | `unpin($event)` | solo existe para quien ya fijó gráficos, y para fijarlos hizo falta el mismo permiso |
