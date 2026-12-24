# Contabilidad: de la entrada de hoy a la propuesta

Generado por `herramientas/mapa_del_menu.py`. Las 32 entradas de hoy salen de los manifiestos del cliente. Quedan 28 como entrada propia y 4 integradas en otra; no se pierde ninguna función.

Las direcciones de hoy se conservan como alias de las nuevas: los favoritos, las pestañas guardadas y los avisos ya enviados las usan.

| Hoy | Grupo de hoy | Dirección | Área nueva | Grupo | Entrada nueva | Nota |
|---|---|---|---|---|---|---|
| Asientos | Documentos | `/accounting/journal-entries` | Contabilidad | Registro | Asientos | Única lista de trabajo: busca, filtra y actúa |
| Asientos recurrentes | Documentos | `/accounting/recurring-entries` | Contabilidad | Registro | — dentro de «Asientos» | Pestaña «Recurrentes» |
| Plantillas de asiento | Documentos | `/accounting/entry-templates` | Contabilidad | Registro | — dentro de «Asientos» | Pestaña «Plantillas» y botón «Usar plantilla» en «Nuevo asiento» |
| Libro: diario | Análisis | `/accounting/daily-journal` | Contabilidad | Libros | Libro diario | Informe: usa el que ya existe en la API |
| Libro: mayor | Análisis | `/accounting/general-ledger` | Contabilidad | Libros | Libro mayor | Páginas, enlaces y selector de libro |
| Mayor de terceros | Análisis | `/accounting/partner-ledger` | Contabilidad | Libros | Mayor de terceros | Parte del diario y enseña la diferencia con los documentos |
| Cierre de período | Documentos | `/accounting/closing/checklist` | Contabilidad | Cierre | Cierre del período | La única puerta para cerrar un mes |
| Periodos contables | Configuración | `/accounting/periods` | Contabilidad | Cierre | — dentro de «Cierre del período» | Pestaña «Calendario»: abrir ejercicios, estado y quién cerró |
| Ajuste por inflación | Documentos | `/accounting/inflation-adjustment` | Contabilidad | Cierre | — dentro de «Cierre del período» | Un paso más, solo si la empresa lo aplica |
| Cierre — anual | Documentos | `/accounting/closing/annual-close` | Contabilidad | Cierre | Cierre anual | Sin cambios de fondo |
| Ajustes de auditoría | Documentos | `/accounting/audit-adjustments` | Contabilidad | Cierre | Ajustes de auditoría | Con la evidencia que se puede abrir |
| Balance general | Análisis | `/reports/financial-statements/balance-sheet` | Contabilidad | Estados e informes | Balance general | — |
| Estado de resultados | Análisis | `/reports/financial-statements/income-statement` | Contabilidad | Estados e informes | Estado de resultados | — |
| Flujo de efectivo | Análisis | `/reports/financial-statements/cash-flow` | Contabilidad | Estados e informes | Flujo de efectivo | — |
| Balanza de comprobación | Análisis | `/reports/financial-statements/trial-balance` | Contabilidad | Estados e informes | Balanza de comprobación | — |
| Consolidación del grupo | Análisis | `/accounting/consolidation` | Contabilidad | Estados e informes | Consolidación del grupo | Solo si la empresa tiene subsidiarias |
| Presupuestos | Documentos | `/accounting/budgets` | Contabilidad | Presupuesto | Presupuestos | — |
| Análisis de variaciones | Análisis | `/accounting/variance-analysis` | Contabilidad | Presupuesto | Variaciones | — |
| Plan de cuentas | Maestros | `/accounting/chart-of-accounts` | Contabilidad | Catálogos | Plan de cuentas | Un solo nombre en menú, pestaña y título |
| Dimensiones analíticas | Configuración | `/accounting/dimensions` | Contabilidad | Catálogos | Dimensiones | — |
| Diarios | Configuración | `/accounting/journals` | Contabilidad | Catálogos | Diarios | — |
| Multilibros | Configuración | `/accounting/ledgers` | Contabilidad | Catálogos | Libros paralelos | Hoy tiene tres nombres |
| Activos fijos | Documentos | `/accounting/fixed-assets` | Activos fijos | — | Activos fijos | Área propia |
| Ejecutar depreciación | Documentos | `/accounting/fixed-assets/depreciation` | Activos fijos | — | Depreciación | Hoy es una acción con entrada de menú; reúne la vista previa y las corridas |
| Conciliación registro↔mayor | Análisis | `/accounting/fixed-assets/reconciliation` | Activos fijos | — | Conciliación con el mayor | — |
| Depreciación fiscal | Análisis | `/accounting/fixed-assets/tax-depreciation` | Activos fijos | — | Depreciación fiscal | — |
| Categorías de activos fijos | Configuración | `/accounting/fixed-assets/categories` | Activos fijos | — | Categorías | — |
| Declaraciones fiscales | Análisis | `/reports/fiscal-returns` | Impuestos | — | Declaraciones fiscales | Encabeza el área |
| Impuestos | Configuración | `/masters/taxes` | Impuestos | — | Impuestos y tasas | Junto a comprobantes, facturación electrónica, retenciones y jurisdicciones, que hoy están en Ajustes |
| Monedas | Configuración | `/masters/currencies` | Ajustes › Moneda y condiciones | — | Monedas | Con las monedas que usa la empresa |
| Tipos de cambio | Configuración | `/masters/currencies/exchange-rates` | Ajustes › Moneda y condiciones | — | Tipos de cambio | — |
| Condiciones de pago | Configuración | `/masters/payment-terms` | Ajustes › Moneda y condiciones | — | Condiciones de pago | Un catálogo de verdad |
