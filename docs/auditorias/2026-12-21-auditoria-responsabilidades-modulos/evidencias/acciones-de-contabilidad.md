# Contabilidad: acciones de cada vista

Generado por `herramientas/acciones_por_vista.py` a partir del código (no se escribe a mano).
Lista cada acción que lleva a una operación de la API o a otra vista. No lista los filtros, los
campos ni lo que solo cambia la pantalla.

- **Protegida**: la pantalla la esconde o la desactiva a quien no tiene el permiso.
- **Sin proteger**: se ofrece a quien puede abrir la vista aunque la API la vaya a rechazar.
- **Protegida por la acción que la abre**: vive dentro de un diálogo al que solo llega quien puede.
- **Libre**: basta con el permiso con el que se abre la vista.

## `/accounting/chart-of-accounts`

**Catálogo de cuentas** · lista · permiso `coa:view` · menú: Maestros › Plan de cuentas

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Exportar | `POST /data-transfer/exports` | — | Libre |
| Importar | abre `/data-imports` | `settings:edit_company` | Protegida |
| Fusionar cuentas | abre `/accounting/chart-of-accounts/merge` | `coa:merge` | Protegida |
| Nueva cuenta | abre `/accounting/chart-of-accounts/:id/edit`; abre `/accounting/chart-of-accounts/new` | `coa:edit`, `coa:create` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/general-ledger/:accountId` | `accounting:view` | **Sin proteger** |
| Editar la cuenta … | abre `/accounting/chart-of-accounts/:id/edit`; abre `/accounting/chart-of-accounts/new` | `coa:edit`, `coa:create` | **Sin proteger** |

## `/accounting/chart-of-accounts/segments-configuration`

**Configuración de segmentos** · formulario · permiso `coa:edit` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `POST /chart-of-accounts/segment-definitions`; abre `/accounting/chart-of-accounts` | `coa:edit`, `coa:view` | Libre |
| Cancelar | abre `/accounting/chart-of-accounts` | `coa:view` | Libre |
| Cargar plantilla | `POST /chart-of-accounts/segment-definitions/initialize` | `coa:edit` | Libre |

## `/accounting/chart-of-accounts/merge`

**Fusionar cuentas** · herramienta · permiso `coa:merge` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Volver al plan de cuentas | abre `/accounting/chart-of-accounts` | `coa:view` | Libre |
| Fusionar | `POST /chart-of-accounts/merge` | `coa:merge` | Libre |

## `/accounting/chart-of-accounts/new`

**Nueva cuenta** · formulario · permiso `coa:create` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/chart-of-accounts/:id/edit`.

## `/accounting/chart-of-accounts/:id/edit`

**Editar cuenta** · formulario · permiso `coa:edit` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /chart-of-accounts/:id`; `POST /chart-of-accounts`; abre `/accounting/chart-of-accounts` | `coa:edit`, `coa:create`, `coa:view` | Libre |
| Cancelar | abre `/accounting/chart-of-accounts` | `coa:view` | Libre |
| Configurar segmentos | abre `/accounting/chart-of-accounts/segments-configuration` | `coa:edit` | Libre |
| Dimensiones analíticas | abre `/accounting/dimensions` | `dimensions:view` | Protegida |

## `/accounting/journal-entries`

**Asientos contables** · lista · permiso `journal_entries:view` · menú: Documentos › Asientos

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Nuevo asiento | abre `/accounting/journal-entries/new` | `journal_entries:create` | Protegida |
| Sin numerar | abre `/accounting/journal-entries/:id/edit` | `journal_entries:edit` | **Sin proteger** |
| Más acciones | abre `/accounting/journal-entries/:id/edit` | `journal_entries:edit` | **Sin proteger** |

## `/accounting/journal-entries/new`

**Nuevo asiento contable** · formulario · permiso `journal_entries:create` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/journal-entries/:id/edit`.

## `/accounting/journal-entries/import`

**Importar asientos contables** · herramienta · permiso `journal_entries:create` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Enlace de la fila o del dato | abre `/accounting/journal-entries` | `journal_entries:view` | Libre |
| Previsualizar importación | `POST /journal-entries/import/preview` | `journal_entries:create` | Libre |
| Confirmar e importar | `POST /journal-entries/import/confirm`; abre `/accounting/journal-entries` | `journal_entries:create`, `journal_entries:view` | Libre |

## `/accounting/journal-entries/:id/edit`

**Editar asiento contable** · formulario · permiso `journal_entries:edit` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /journal-entries/:id`; `POST /journal-entries`; abre `/accounting/journal-entries` | `journal_entries:edit`, `journal_entries:create`, `journal_entries:view` | Libre |
| Cancelar | abre `/accounting/journal-entries` | `journal_entries:view` | Libre |

## `/accounting/daily-journal`

**Libro diario** · lista · permiso `journal_entries:view` · menú: Análisis › Libro: diario

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Exportar | `POST /data-transfer/exports` | — | Libre |
| Sin numerar | abre `/accounting/journal-entries/:id/edit` | `journal_entries:edit` | **Sin proteger** |

## `/accounting/general-ledger`

**Libro mayor** · lista · permiso `accounting:view` · menú: Análisis › Libro: mayor

Elegir cuenta y período; exportar CSV en el navegador. **Sin enlace del movimiento a su asiento.**

## `/accounting/ledgers/new`

**Nuevo libro contable** · formulario · permiso `accounting:manage_ledgers` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/ledgers/:id/edit`.

## `/accounting/ledgers/:id/edit`

**Editar libro contable** · formulario · permiso `accounting:manage_ledgers` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /accounting/ledgers/:id`; `POST /accounting/ledgers`; abre `/accounting/general-ledger` | `accounting:manage_ledgers`, `accounting:view` | Libre |
| Cancelar | abre `/accounting/general-ledger` | `accounting:view` | Libre |

## `/accounting/general-ledger/:accountId`

**Libro mayor** · lista · permiso `accounting:view` · menú: sin entrada

Igual que `/accounting/general-ledger`, con la cuenta ya elegida.

## `/accounting/partner-ledger`

**Mayor de terceros** · lista · permiso `accounting:view` · menú: Análisis › Mayor de terceros

Elegir cliente o proveedor y período; cada línea abre su documento (`partner-ledger.page.html:79`). Sin exportar ni imprimir.

## `/accounting/subsidiary-ledgers`

**Mayor de terceros** · lista · permiso `accounting:view` · menú: sin entrada

Dirección antigua de `/accounting/partner-ledger`; muestra lo mismo.

## `/accounting/consolidation`

**Consolidación del grupo** · lista · permiso `financials:consolidate` · menú: Análisis › Consolidación del grupo

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Reintentar | `POST /consolidation/run` | `financials:consolidate` | Libre |
| Consolidar | `POST /consolidation/run` | `financials:consolidate` | Libre |

## `/accounting/recurring-entries`

**Asientos recurrentes** · lista · permiso `journal_entries:view` · menú: Documentos › Asientos recurrentes

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Nuevo asiento recurrente | abre `/accounting/recurring-entries/new` | `journal_entries:create` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/recurring-entries/:id` | `journal_entries:view` | Libre |

## `/accounting/recurring-entries/new`

**Nuevo asiento recurrente** · formulario · permiso `journal_entries:create` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/recurring-entries/:id`.

## `/accounting/recurring-entries/:id`

**Asiento recurrente** · formulario · permiso `journal_entries:view` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /recurring-journal-entries/:id`; `POST /recurring-journal-entries` | `journal_entries:edit`, `journal_entries:create` | **Sin proteger** |
| Eliminar asiento recurrente | `DELETE /recurring-journal-entries/:id` | `journal_entries:edit` | Protegida |

## `/accounting/entry-templates`

**Plantillas de asiento** · lista · permiso `journal_entries:view` · menú: Documentos › Plantillas de asiento

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Nueva plantilla | abre `/accounting/entry-templates/new` | `journal_entries:create` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/entry-templates/:id` | `journal_entries:view` | Libre |

## `/accounting/entry-templates/new`

**Nueva plantilla de asiento** · formulario · permiso `journal_entries:create` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/entry-templates/:id`.

## `/accounting/entry-templates/:id`

**Plantilla de asiento** · formulario · permiso `journal_entries:view` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /journal-entry-templates/:id`; `POST /journal-entry-templates` | `journal_entries:edit`, `journal_entries:create` | **Sin proteger** |
| Registrar asiento | `POST /journal-entry-templates/:id/create-entry` | `journal_entries:create` | Protegida |
| Eliminar plantilla | `DELETE /journal-entry-templates/:id` | `journal_entries:edit` | Protegida |

## `/accounting/dimensions`

**Dimensiones analíticas** · lista · permiso `dimensions:view` · menú: Configuración › Dimensiones analíticas

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /dimensions/:id`; `POST /dimensions` | `dimensions:manage` | Protegida |
| Eliminar dimensión | `DELETE /dimensions/:id` | `dimensions:manage` | Protegida |
| Exigir | `POST /dimensions/rules` | `dimensions:manage` | Protegida |
| Quitar | `DELETE /dimensions/rules/:accountId/:dimensionId` | `dimensions:manage` | Protegida |

## `/accounting/ledgers`

**Libros contables** · lista · permiso `accounting:manage_ledgers` · menú: Configuración › Multilibros

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Crear nuevo libro | abre `/accounting/ledgers/new` | `accounting:manage_ledgers` | Protegida |
| Editar | abre `/accounting/ledgers/:id/edit` | `accounting:manage_ledgers` | Libre |

## `/accounting/journals`

**Diarios** · lista · permiso `journal_entries:view` · menú: Configuración › Diarios

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Crear diario | abre `/accounting/journals/new` | `journal_entries:create` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/journals/:id/edit` | `journal_entries:view` | Libre |
| Editar | abre `/accounting/journals/:id/edit` | `journal_entries:view` | Libre |
| Eliminar | `DELETE /journals/:id` | `accounting:manage_ledgers` | **Sin proteger** |

## `/accounting/journals/new`

**Nuevo diario** · formulario · permiso `journal_entries:create` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/journals/:id/edit`.

## `/accounting/journals/:id/edit`

**Editar diario** · formulario · permiso `journal_entries:view` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /journals/:id`; `POST /journals`; abre `/accounting/journals` | `accounting:manage_ledgers`, `journal_entries:view` | **Sin proteger** |
| Cancelar | abre `/accounting/journals` | `journal_entries:view` | Libre |

## `/accounting/periods`

**Periodos contables** · lista · permiso `accounting:view` · menú: Configuración › Periodos contables

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Cerrar período | `POST /accounting/close-period` | `accounting:close_period` | **Sin proteger** |
| Reabrir | `POST /accounting/reopen-period` | `accounting:reopen_period` | **Sin proteger** |

## `/accounting/fixed-assets`

**Activos fijos** · lista · permiso `fixed_assets:view` · menú: Documentos › Activos fijos

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Categorías | abre `/accounting/fixed-assets/categories` | `fixed_assets:view` | Protegida |
| Depreciación fiscal | abre `/accounting/fixed-assets/tax-depreciation` | `fixed_assets:view` | Protegida |
| Ejecutar depreciación | abre `/accounting/fixed-assets/depreciation` | `fixed_assets:view` | Protegida |
| Nuevo activo | abre `/accounting/fixed-assets/new` | `fixed_assets:manage` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/:id` | `fixed_assets:view` | Libre |

## `/accounting/fixed-assets/new`

**Nuevo activo fijo** · formulario · permiso `fixed_assets:manage` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/fixed-assets/:id/edit`.

## `/accounting/fixed-assets/depreciation`

**Ejecutar depreciación** · lista · permiso `fixed_assets:view` · menú: Documentos › Ejecutar depreciación

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Corridas anteriores | abre `/accounting/fixed-assets/depreciation-runs` | `fixed_assets:view` | Protegida |
| Registrar depreciación | `POST /fixed-assets/depreciation-runs` | `fixed_assets:manage` | Protegida |
| Ver la corrida | abre `/accounting/fixed-assets/depreciation-runs/:id` | `fixed_assets:view` | Libre |
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/:id/edit` | `fixed_assets:manage` | **Sin proteger** |
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/:id` | `fixed_assets:view` | Libre |

## `/accounting/fixed-assets/depreciation-runs`

**Corridas de depreciación** · lista · permiso `fixed_assets:view` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Ejecutar depreciación | abre `/accounting/fixed-assets/depreciation` | `fixed_assets:view` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/depreciation-runs/:id` | `fixed_assets:view` | Libre |
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/:id` | `fixed_assets:view` | Libre |

## `/accounting/fixed-assets/depreciation-runs/:id`

**Corrida de depreciación** · documento · permiso `fixed_assets:view` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/:id` | `fixed_assets:view` | Libre |

## `/accounting/fixed-assets/categories`

**Categorías de activos fijos** · lista · permiso `fixed_assets:view` · menú: Configuración › Categorías de activos fijos

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Nueva categoría | abre `/accounting/fixed-assets/categories/new` | `fixed_assets:manage` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/categories/:id` | `fixed_assets:manage` | **Sin proteger** |
| Revaluar la clase | abre `/accounting/fixed-assets/categories/:id/revaluation` | `fixed_assets:manage` | Protegida |

## `/accounting/fixed-assets/categories/new`

**Nueva categoría de activos** · formulario · permiso `fixed_assets:manage` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/fixed-assets/categories/:id`.

## `/accounting/fixed-assets/categories/:id`

**Categoría de activos** · formulario · permiso `fixed_assets:manage` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /fixed-assets/categories/:id`; `POST /fixed-assets/categories` | `fixed_assets:manage` | Libre |

## `/accounting/fixed-assets/categories/:id/revaluation`

**Revaluación de la clase** · formulario · permiso `fixed_assets:manage` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `POST /fixed-assets/categories/:id/revaluation` | `fixed_assets:manage` | Libre |
| Calcular | `POST /fixed-assets/categories/:id/revaluation/preview` | `fixed_assets:manage` | Libre |

## `/accounting/fixed-assets/reconciliation`

**Conciliación registro↔mayor** · lista · permiso `fixed_assets:view` · menú: Análisis › Conciliación registro↔mayor

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/:id` | `fixed_assets:view` | Libre |
| Ver el activo | abre `/accounting/fixed-assets/:id` | `fixed_assets:view` | Libre |
| Vincular con el mayor | abre `/accounting/fixed-assets/:id/capitalization` | `fixed_assets:manage` | Protegida |
| Enlace de la fila o del dato | abre `/accounts-payable/:id` | `accounts_payable:view` | **Sin proteger** |
| Registrar como activo | abre `/accounting/fixed-assets/new` | `fixed_assets:manage` | Protegida |

## `/accounting/fixed-assets/tax-depreciation`

**Depreciación fiscal** · lista · permiso `fixed_assets:view` · menú: Análisis › Depreciación fiscal

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/:id` | `fixed_assets:view` | Libre |

## `/accounting/inflation-adjustment`

**Ajuste por inflación** · lista · permiso `accounting:view` · menú: Documentos › Ajuste por inflación

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Reemplazar reexpresión | `POST /accounting/inflation-adjustment/runs` | `accounting:run_inflation_adjustment` | Protegida |
| Registra un mes que la plataforma aún no cargó, tal como lo publicó el | `POST /price-indices/:code/values` | `accounting:manage_price_indices` | Protegida |
| Deshacer | `POST /accounting/inflation-adjustment/runs/:id/reverse` | `accounting:run_inflation_adjustment` | Protegida |

## `/accounting/fixed-assets/:id`

**Activo fijo** · documento · permiso `fixed_assets:view` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Editar | abre `/accounting/fixed-assets/:id/edit` | `fixed_assets:manage` | Protegida |
| Dar de baja | abre `/accounting/fixed-assets/:id/dispose` | `fixed_assets:dispose` | Protegida |
| Eliminar | `DELETE /fixed-assets/:id` | `fixed_assets:manage` | Protegida |
| Vincular con el mayor | abre `/accounting/fixed-assets/:id/capitalization` | `fixed_assets:manage` | Protegida |
| Ver factura | abre `/accounts-payable/:id` | `accounts_payable:view` | **Sin proteger** |
| Cambiar | abre `/accounting/fixed-assets/:id/capitalization` | `fixed_assets:manage` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/fixed-assets/categories/:id` | `fixed_assets:manage` | **Sin proteger** |
| Registrar mejora | abre `/accounting/fixed-assets/:id/events/new` | `fixed_assets:manage` | Protegida |
| Registrar deterioro | abre `/accounting/fixed-assets/:id/events/new` | `fixed_assets:manage` | Protegida |
| Revertir deterioro | abre `/accounting/fixed-assets/:id/events/new` | `fixed_assets:manage` | Protegida |
| Revaluar | abre `/accounting/fixed-assets/:id/events/new` | `fixed_assets:manage` | Protegida |
| Baja parcial | abre `/accounting/fixed-assets/:id/events/new` | `fixed_assets:manage` | Protegida |
| Trasladar | abre `/accounting/fixed-assets/:id/events/new` | `fixed_assets:manage` | Protegida |
| Anular | `POST /fixed-assets/:id/events/:eventId/void` | `fixed_assets:manage` | Protegida |
| corrida | abre `/accounting/fixed-assets/depreciation-runs/:id` | `fixed_assets:view` | Libre |

## `/accounting/fixed-assets/:id/edit`

**Editar activo fijo** · formulario · permiso `fixed_assets:manage` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /fixed-assets/:id`; `POST /fixed-assets` | `fixed_assets:manage` | Libre |
| Cambiar | abre `/accounting/fixed-assets/:id/capitalization` | `fixed_assets:manage` | Libre |

## `/accounting/fixed-assets/:id/capitalization`

**Capitalización del activo** · formulario · permiso `fixed_assets:manage` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `POST /fixed-assets/:id/capitalization` | `fixed_assets:manage` | Libre |

## `/accounting/fixed-assets/:id/events/new`

**Evento del activo** · formulario · permiso `fixed_assets:manage` · menú: sin entrada

Calcular → `POST /fixed-assets/:id/events/preview`; Guardar → `POST /fixed-assets/:id/events` (`fixed-assets.service.ts:765-770`). Permiso `fixed_assets:manage`, el de la vista.

## `/accounting/fixed-assets/:id/dispose`

**Baja de activo fijo** · formulario · permiso `fixed_assets:dispose` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `POST /fixed-assets/:id/dispose` | `fixed_assets:dispose` | Libre |

## `/accounting/budgets`

**Presupuestos** · lista · permiso `budgets:view` · menú: Documentos › Presupuestos

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Análisis de variaciones | abre `/accounting/variance-analysis` | `budgets:view` | Protegida |
| Nuevo presupuesto | abre `/accounting/budgets/new` | `budgets:manage` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/budgets/:id` | `budgets:view` | Libre |
| Eliminar | `DELETE /budgets/:id` | `budgets:manage` | Protegida |

## `/accounting/budgets/new`

**Nuevo presupuesto** · formulario · permiso `budgets:manage` · menú: sin entrada

Mismo componente y mismas acciones que `/accounting/budgets/:id`.

## `/accounting/budgets/:id`

**Presupuesto** · formulario · permiso `budgets:view` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /budgets/:id`; `POST /budgets` | `budgets:manage` | **Sin proteger** |
| Abrir en análisis de variaciones | abre `/accounting/variance-analysis` | `budgets:view` | Libre |
| Copiar a … meses | `POST /budgets/:id/copy` | `budgets:manage` | Protegida |

## `/accounting/variance-analysis`

**Análisis de variaciones** · panel · permiso `budgets:view` · menú: Análisis › Análisis de variaciones

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Presupuestos | abre `/accounting/budgets` | `budgets:view` | Protegida |

## `/accounting/closing/annual-close`

**Cierre anual** · panel · permiso `accounting:close_year` · menú: Documentos › Cierre — anual

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Cerrar ejercicio | `POST /accounting/year-end-close` | `accounting:close_year` | Libre |
| Reabrir ejercicio | `POST /accounting/year-end-close/reopen` | `accounting:reopen_year` | Protegida |

## `/accounting/audit-adjustments`

**Ajustes de auditoría** · lista · permiso `audit:view_trail` · menú: Documentos › Ajustes de auditoría

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Proponer ajuste | abre `/accounting/audit-adjustments/new` | `audit:propose_adjustment` | Protegida |
| Enlace de la fila o del dato | abre `/accounting/audit-adjustments/:id` | `audit:view_trail` | Libre |

## `/accounting/audit-adjustments/new`

**Nuevo ajuste de auditoría** · formulario · permiso `audit:propose_adjustment` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `POST /audit/adjustments` | `audit:propose_adjustment` | Libre |

## `/accounting/audit-adjustments/:id`

**Ajuste de auditoría** · documento · permiso `audit:view_trail` · menú: sin entrada

Adjuntar evidencia → `POST /audit/adjustments/:id/evidence`, protegida con `audit:propose_adjustment` (`audit-adjustment-detail.page.html:14`); enlace al asiento (`:63`). **La evidencia no se puede abrir.**

## `/accounting/closing/checklist`

**Listas de cierre** · panel · permiso `accounting:view` · menú: Documentos › Cierre de período

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Cerrar período | `POST /accounting/close-period` | `accounting:close_period` | Protegida |
| … hallazgos graves sin revisar en el periodo | abre `/reports/anomalies` | `ai_anomalies:view` | **Sin proteger** |
| … facturas recibidas por correo esperan revisión | abre `/accounts-payable` | `accounts_payable:view` | **Sin proteger** |
| Escribirlo de nuevo | `POST /ai/close-assistant/:periodId/plan` | `ai_reports:view` | Protegida |

## `/reports/financial-statements/balance-sheet`

**Balance general** · panel · permiso `reports:view_financial` · menú: Análisis › Balance general

Fecha, dimensión, exportar CSV y actualizar. **Ninguna cifra se abre.**

## `/reports/financial-statements/income-statement`

**Estado de resultados** · panel · permiso `reports:view_financial` · menú: Análisis › Estado de resultados

Período, dimensión, exportar CSV y actualizar. **Ninguna cifra se abre.**

## `/reports/financial-statements/trial-balance`

**Balanza de comprobación** · panel · permiso `reports:view_financial` · menú: Análisis › Balanza de comprobación

Período, dimensión, exportar CSV y actualizar; cada cuenta abre su mayor con el mismo período (`trial-balance.page.html:102`).

## `/reports/financial-statements/cash-flow`

**Flujo de efectivo** · panel · permiso `reports:view_financial` · menú: Análisis › Flujo de efectivo

Período, dimensión, exportar CSV y actualizar. **Ninguna cifra se abre.**

## `/reports/fiscal-returns`

**Declaraciones fiscales** · lista · permiso `reports:view_financial` · menú: Análisis › Declaraciones fiscales

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| … registros | `POST /compliance/filings/:kind/:year/:month/check` | `reports:view_financial` | Libre |
| Comprobar | `POST /compliance/filings/:kind/:year/:month/check` | `reports:view_financial` | Libre |
| Registrar rectificativa | `POST /compliance/filings/:kind/:year/:month/submission` | `accounting:close_period` | Protegida |
| Deshacer presentación | `DELETE /compliance/filings/:kind/:year/:month/submission` | `accounting:close_period` | Protegida |

## `/masters/taxes`

**Impuestos** · lista · permiso `taxes:view` · menú: Configuración › Impuestos

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Nuevo impuesto | abre `/masters/taxes/new` | `taxes:create` | Protegida |
| Estado | `POST /localization/tax-jurisdictions` | `taxes:create` | **Sin proteger** |
| Eliminar | `DELETE /taxes/:id` | `taxes:delete` | Protegida |

## `/masters/taxes/new`

**Nuevo impuesto** · formulario · permiso `taxes:create` · menú: sin entrada

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Guardar | `PATCH /taxes/:id`; `POST /taxes`; abre `/masters/taxes` | `taxes:edit`, `taxes:create`, `taxes:view` | Libre |
| Cancelar | abre `/masters/taxes` | `taxes:view` | Libre |

## `/masters/currencies`

**Monedas** · lista · permiso `currencies:view` · menú: Configuración › Monedas

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Tipos de cambio | abre `/masters/currencies/exchange-rates` | `currencies:view` | Protegida |
| Nueva moneda | `POST /currencies` | `currencies:manage + platform:reference_data:manage` | Protegida |
| Guardar | `POST /currencies` | `currencies:manage + platform:reference_data:manage` | Protegida por la acción que la abre |

## `/masters/currencies/exchange-rates`

**Tipos de cambio** · lista · permiso `currencies:view` · menú: Configuración › Tipos de cambio

| Acción | A dónde llega | Permiso | En la pantalla |
|---|---|---|---|
| Importar | `POST /exchange-rates/import` | `exchange_rates:manage` | Protegida |
| Registrar tasa | `POST /exchange-rates` | `exchange_rates:manage` | Protegida |
| Guardar tasa | `POST /exchange-rates` | `exchange_rates:manage` | Protegida por la acción que la abre |
| Importar tasas | `POST /exchange-rates/import` | `exchange_rates:manage` | Protegida por la acción que la abre |
| Eliminar | `DELETE /exchange-rates/:id` | `exchange_rates:manage` | Protegida |

## `/masters/payment-terms`

**Términos de pago** · lista · permiso `treasury:view` · menú: Configuración › Condiciones de pago

Ninguna: es una lista de solo lectura que se calcula con los clientes.

## Menús contextuales (clic derecho o «···»)

| Archivo | Acción | Operación | Permiso declarado |
|---|---|---|---|
| `features/accounting/journal-entries/journal-entries.page.ts:64` | Revertir asiento | `POST /journal-entries/:id/reverse` | `journal_entries:create` |
| `features/accounting/fixed-assets/fixed-assets.page.ts:84` | Editar | abre `/accounting/fixed-assets/:id/edit` | `fixed_assets:manage` |
| `features/accounting/fixed-assets/fixed-assets.page.ts:85` | Dar de baja | abre `/accounting/fixed-assets/:id/dispose` | `fixed_assets:dispose` |
| `features/accounting/fixed-assets/fixed-assets.page.ts:91` | Eliminar | abre `/accounting/fixed-assets/:id` | `fixed_assets:manage` |
| `features/accounting/fixed-assets/fixed-asset-categories.page.ts:70` | Editar | abre `/accounting/fixed-assets/categories/:id` | `fixed_assets:manage` |
| `features/accounting/fixed-assets/fixed-asset-categories.page.ts:73` | Revaluar la clase | abre `/accounting/fixed-assets/categories/:id/revaluation` | `fixed_assets:manage` |
| `features/accounting/fixed-assets/fixed-asset-categories.page.ts:82` | Activar o retirar | `PATCH /fixed-assets/categories/:id` | `fixed_assets:manage` |
| `features/accounting/fixed-assets/fixed-asset-categories.page.ts:93` | Eliminar | `DELETE /fixed-assets/categories/:id` | `fixed_assets:manage` |
