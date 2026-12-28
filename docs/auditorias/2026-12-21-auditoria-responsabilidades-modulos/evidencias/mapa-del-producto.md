# El producto completo: de la entrada de hoy a la propuesta

Generado por `herramientas/mapa_del_producto.py`. Las entradas de hoy salen de los manifiestos del cliente y del registro de Ajustes; la propuesta se razona en la [auditoría visual](../09-auditoria-visual.md). Las direcciones de hoy se conservan como alias.

Son 88 entradas de menú y 29 secciones de Ajustes: 117 en total. 71 se quedan como están, 14 solo cambian de nombre, 27 cambian de sitio y 5 se integran en otra. Ninguna función se pierde, y 6 que hoy no tienen entrada pasan a tenerla.

## Mi trabajo

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Inicio | Bandeja | `/overview` | Se queda | Mi trabajo › Inicio | — |
| Aprobaciones | Bandeja | `/approvals` | Se queda, con otro nombre | Mi trabajo › Bandeja | Una sola lista: aprobaciones y tareas (V-03) |
| Flujos de trabajo | Configuración | `/workflows` | Cambia de sitio | Ajustes › Aprobaciones y automatización › Flujos de trabajo | Diseñar procesos es administrar, no «mi trabajo» (V-02) |
| Ejecuciones | Configuración | `/workflow-instances` | Cambia de sitio | Ajustes › Aprobaciones y automatización › Ejecuciones | Supervisar procesos es administrar (V-02) |
| Mis tareas | Bandeja | `/workflow-tasks` | Se integra | Mi trabajo, dentro de «Bandeja» | Una tarea de aprobación sale hoy en las dos (V-03) |
| Todos los documentos | Documentos | `/documents/repository` | Cambia de sitio | Archivos › Archivos | Archivo de toda la empresa, sin la pestaña «Plantillas» (V-01, V-02) |

## Ventas

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Facturas | Documentos | `/invoices` | Se queda | Ventas › Vender › Facturas | — |
| Cotizaciones | Documentos | `/quotes` | Se queda | Ventas › Vender › Cotizaciones | Con su propio permiso (V-07) |
| Cobranza | Documentos | `/collections` | Se queda | Ventas › Cobrar › Cobranza | — |
| Recibos | Documentos | `/customer-receipts` | Se queda | Ventas › Cobrar › Recibos | — |
| Clientes | Maestros | `/contacts/customers` | Se queda | Ventas › Catálogos › Clientes | — |
| Listas de precios | Maestros | `/masters/price-lists` | Se queda | Ventas › Catálogos › Listas de precios | — |
| Tickets de punto de venta | Documentos | `/sales/history` | Se queda, con otro nombre | Ventas › Vender › Tickets | Con el permiso de la caja, el que exige la API (V-07, V-19) |
| Punto de venta | Documentos | `/sales/pos` | Se queda | Ventas › Vender › Punto de venta | — |
| Antigüedad de saldos | Análisis | `/reports/aging/receivables` | Se queda | Ventas › Cobrar › Antigüedad de saldos | — |

## Compras

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Facturas | Documentos | `/accounts-payable` | Se queda, con otro nombre | Compras › Pagar › Facturas de proveedor | Hoy «Facturas» nombra dos cosas, aquí y en Ventas |
| Pagos a proveedores | Documentos | `/accounts-payable/payments` | Se queda | Compras › Pagar › Pagos a proveedores | — |
| Documentos electrónicos recibidos | Documentos | `/accounts-payable/received` | Se queda, con otro nombre | Compras › Pagar › Comprobantes recibidos | El nombre de hoy se corta en el menú (V-08) |
| Notas de débito | Documentos | `/accounts-payable/debit-notes` | Se queda | Compras › Pagar › Notas de débito | — |
| Proveedores | Maestros | `/contacts/suppliers` | Se queda | Compras › Catálogos › Proveedores | — |
| Órdenes de compra | Documentos | `/purchasing/orders` | Se queda | Compras › Abastecer › Órdenes de compra | — |
| Recepciones | Documentos | `/purchasing/receipts` | Se queda | Compras › Abastecer › Recepciones | — |
| Costos de importación | Documentos | `/purchasing/landed-costs` | Se queda | Compras › Abastecer › Costos de importación | Con un permiso que Compras tenga (V-20) |
| Solicitudes de cotización | Documentos | `/purchasing/rfqs` | Se queda | Compras › Abastecer › Solicitudes de cotización | — |
| Acuerdos de compra | Documentos | `/purchasing/agreements` | Se queda | Compras › Abastecer › Acuerdos de compra | — |
| Requisiciones | Documentos | `/purchasing/requisitions` | Se queda | Compras › Abastecer › Requisiciones | El grupo sigue el orden del proceso; hoy está al revés (V-08) |
| Antigüedad de saldos | Análisis | `/reports/aging/payables` | Se queda | Compras › Pagar › Antigüedad de saldos | — |

## Inventario

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Productos | Maestros | `/inventory/products` | Se queda | Inventario › Catálogos › Productos | — |
| Predicciones de demanda | Análisis | `/inventory/predictions` | Se queda | Inventario › Consultar › Predicciones de demanda | — |
| Existencias | Análisis | `/inventory/stock` | Se queda | Inventario › Consultar › Existencias | — |
| Kárdex | Análisis | `/inventory/movements` | Se queda | Inventario › Consultar › Kárdex | — |
| Reservas de existencias | Análisis | `/inventory/reservations` | Se queda | Inventario › Mover › Reservas de existencias | Es un registro de trabajo, no un análisis (V-10) |
| Lotes y series | Análisis | `/inventory/lots` | Se queda | Inventario › Mover › Lotes y series | Es un registro de trabajo, no un análisis (V-10) |
| Ajustes de inventario | Documentos | `/inventory/adjustments` | Se queda | Inventario › Mover › Ajustes de inventario | — |
| Transferencias | Documentos | `/inventory/transfers` | Se queda | Inventario › Mover › Transferencias | — |
| Categorías | Configuración | `/inventory/categories` | Se queda | Inventario › Catálogos › Categorías | — |
| Almacenes | Configuración | `/masters/warehouses` | Se queda | Inventario › Catálogos › Almacenes | Legible con el permiso de Inventario (V-20) |
| Unidades de medida | Configuración | `/masters/units-of-measure` | Se queda | Inventario › Catálogos › Unidades de medida | — |

## Tesorería

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Tablero | Bandeja | `/accounting/treasury` | Se queda, con otro nombre | Tesorería › Efectivo › Posición de efectivo | Hoy «Tablero», «Tesorería» y «Posición de efectivo» (V-09) |
| Flujo de caja proyectado | Análisis | `/accounting/treasury/cash-flow` | Se queda | Tesorería › Efectivo › Flujo de caja proyectado | — |
| Conciliación — manual | Documentos | `/accounting/reconciliation` | Se queda, con otro nombre | Tesorería › Efectivo › Conciliación bancaria | Hoy tiene tres nombres (V-09) |
| Bancos | Configuración | `/masters/banks` | Se queda | Tesorería › Catálogos › Bancos | — |
| Formas de pago | Configuración | `/masters/payment-methods` | Se queda | Tesorería › Catálogos › Formas de pago | La pestaña dice «Métodos de pago» (V-09) |

## Contabilidad

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Plan de cuentas | Maestros | `/accounting/chart-of-accounts` | Se queda | Contabilidad › Catálogos › Plan de cuentas | Un solo nombre en menú, pestaña y título |
| Asientos | Documentos | `/accounting/journal-entries` | Se queda | Contabilidad › Registro › Asientos | Única lista de trabajo: busca, filtra y actúa |
| Libro: diario | Análisis | `/accounting/daily-journal` | Se queda, con otro nombre | Contabilidad › Libros › Libro diario | Informe: usa el que ya existe en la API |
| Libro: mayor | Análisis | `/accounting/general-ledger` | Se queda, con otro nombre | Contabilidad › Libros › Libro mayor | Páginas, enlaces y selector de libro |
| Mayor de terceros | Análisis | `/accounting/partner-ledger` | Se queda | Contabilidad › Libros › Mayor de terceros | Parte del diario y enseña la diferencia con los documentos |
| Consolidación del grupo | Análisis | `/accounting/consolidation` | Se queda | Contabilidad › Estados e informes › Consolidación del grupo | Solo si la empresa tiene subsidiarias |
| Asientos recurrentes | Documentos | `/accounting/recurring-entries` | Se integra | Contabilidad › Registro, dentro de «Asientos» | Pestaña «Recurrentes» |
| Plantillas de asiento | Documentos | `/accounting/entry-templates` | Se integra | Contabilidad › Registro, dentro de «Asientos» | Pestaña «Plantillas» y botón «Usar plantilla» en «Nuevo asiento» |
| Dimensiones analíticas | Configuración | `/accounting/dimensions` | Se queda, con otro nombre | Contabilidad › Catálogos › Dimensiones | — |
| Multilibros | Configuración | `/accounting/ledgers` | Se queda, con otro nombre | Contabilidad › Catálogos › Libros paralelos | Hoy tiene tres nombres |
| Diarios | Configuración | `/accounting/journals` | Se queda | Contabilidad › Catálogos › Diarios | — |
| Periodos contables | Configuración | `/accounting/periods` | Se integra | Contabilidad › Cierre, dentro de «Cierre del período» | Pestaña «Calendario»: abrir ejercicios, estado y quién cerró |
| Activos fijos | Documentos | `/accounting/fixed-assets` | Cambia de sitio | Activos fijos › Activos fijos | Área propia |
| Ejecutar depreciación | Documentos | `/accounting/fixed-assets/depreciation` | Cambia de sitio | Activos fijos › Depreciación | Hoy es una acción con entrada de menú; reúne la vista previa y las corridas |
| Categorías de activos fijos | Configuración | `/accounting/fixed-assets/categories` | Cambia de sitio | Activos fijos › Categorías | — |
| Conciliación registro↔mayor | Análisis | `/accounting/fixed-assets/reconciliation` | Cambia de sitio | Activos fijos › Conciliación con el mayor | — |
| Depreciación fiscal | Análisis | `/accounting/fixed-assets/tax-depreciation` | Cambia de sitio | Activos fijos › Depreciación fiscal | — |
| Ajuste por inflación | Documentos | `/accounting/inflation-adjustment` | Se integra | Contabilidad › Cierre, dentro de «Cierre del período» | Un paso más, solo si la empresa lo aplica |
| Presupuestos | Documentos | `/accounting/budgets` | Se queda | Contabilidad › Presupuesto › Presupuestos | — |
| Análisis de variaciones | Análisis | `/accounting/variance-analysis` | Se queda, con otro nombre | Contabilidad › Presupuesto › Variaciones | — |
| Cierre — anual | Documentos | `/accounting/closing/annual-close` | Se queda, con otro nombre | Contabilidad › Cierre › Cierre anual | Sin cambios de fondo |
| Ajustes de auditoría | Documentos | `/accounting/audit-adjustments` | Se queda | Contabilidad › Cierre › Ajustes de auditoría | Con la evidencia que se puede abrir |
| Cierre de período | Documentos | `/accounting/closing/checklist` | Se queda, con otro nombre | Contabilidad › Cierre › Cierre del período | La única puerta para cerrar un mes |
| Balance general | Análisis | `/reports/financial-statements/balance-sheet` | Se queda | Contabilidad › Estados e informes › Balance general | — |
| Estado de resultados | Análisis | `/reports/financial-statements/income-statement` | Se queda | Contabilidad › Estados e informes › Estado de resultados | — |
| Balanza de comprobación | Análisis | `/reports/financial-statements/trial-balance` | Se queda | Contabilidad › Estados e informes › Balanza de comprobación | — |
| Flujo de efectivo | Análisis | `/reports/financial-statements/cash-flow` | Se queda | Contabilidad › Estados e informes › Flujo de efectivo | — |
| Declaraciones fiscales | Análisis | `/reports/fiscal-returns` | Cambia de sitio | Impuestos › Declaraciones fiscales | Encabeza el área |
| Impuestos | Configuración | `/masters/taxes` | Cambia de sitio | Impuestos › Impuestos y tasas | Junto a comprobantes, facturación electrónica, retenciones y jurisdicciones, que hoy están en Ajustes |
| Monedas | Configuración | `/masters/currencies` | Cambia de sitio | Ajustes › Moneda y condiciones › Monedas | Con las monedas que usa la empresa |
| Tipos de cambio | Configuración | `/masters/currencies/exchange-rates` | Cambia de sitio | Ajustes › Moneda y condiciones › Tipos de cambio | — |
| Condiciones de pago | Configuración | `/masters/payment-terms` | Cambia de sitio | Ajustes › Moneda y condiciones › Condiciones de pago | Un catálogo de verdad |

## RR.HH. y nómina

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Mis volantes | Bandeja | `/payroll/my-payslips` | Cambia de sitio | Mi trabajo › Mis volantes | Es de cada persona, no de quien administra la nómina (V-02) |
| Nóminas | Documentos | `/payroll/runs` | Se queda | RR.HH. y nómina › Nómina › Nóminas | — |
| Empleados | Maestros | `/hcm/employees` | Se queda | RR.HH. y nómina › Personas › Empleados | — |
| Departamentos | Maestros | `/hcm/departments` | Se queda | RR.HH. y nómina › Personas › Departamentos | — |
| Conceptos | Maestros | `/payroll/concepts` | Se queda | RR.HH. y nómina › Nómina › Conceptos | — |
| Parámetros de ley | Maestros | `/payroll/parameters` | Se queda | RR.HH. y nómina › Nómina › Parámetros de ley | — |

## Análisis

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Calidad de datos | Análisis | `/reports/data-quality` | Cambia de sitio | Ajustes › Conexiones y datos › Calidad de datos | Decidir duplicados es mantener catálogos, no analizar (V-10, V-11) |
| Informe del gerente | Análisis | `/reports/manager-report` | Se queda | Análisis › Informe del gerente | — |
| Anomalías | Análisis | `/reports/anomalies` | Se queda | Análisis › Anomalías | — |
| Rentabilidad por producto | Análisis | `/reports/profitability-by-product` | Se queda | Análisis › Rentabilidad por producto | — |
| Rentabilidad por cliente | Análisis | `/reports/profitability-by-customer` | Se queda | Análisis › Rentabilidad por cliente | — |
| Mapa de relaciones | Análisis | `/reports/relationship-map` | Se queda | Análisis › Mapa de relaciones | — |
| DataSheets | Análisis | `/datasheets` | Se queda, con otro nombre | Análisis › Hojas de datos | Hoy el menú dice «DataSheets» (V-09) |

## Ajustes › Tu cuenta

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Mi perfil | — | `#settings/my-profile` | Se queda | Ajustes › Tu cuenta › Mi perfil | — |
| Seguridad de la cuenta | — | `#settings/account-security` | Se queda | Ajustes › Tu cuenta › Seguridad de la cuenta | — |
| Preferencias | — | `#settings/preferences` | Se queda | Ajustes › Tu cuenta › Preferencias | — |
| Mis empresas | — | `#settings/organizations` | Se queda | Ajustes › Tu cuenta › Mis empresas | — |

## Ajustes › Empresa

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Perfil de la empresa | — | `#settings/profile` | Se queda | Ajustes › Empresa › Perfil de la empresa | — |
| Formato regional | — | `#settings/regional-format` | Se queda | Ajustes › Empresa › Formato regional | — |
| Marca de la empresa | — | `#settings/branding` | Se queda | Ajustes › Empresa › Marca de la empresa | Solo la apariencia de la aplicación; el logo de los documentos va en su diseño (V-01) |
| Estructura empresarial | — | `#settings/subsidiaries` | Se queda | Ajustes › Empresa › Estructura empresarial | — |
| Sucursales | — | `#settings/branches` | Se queda | Ajustes › Empresa › Sucursales | — |
| Correo saliente | — | `#settings/smtp` | Cambia de sitio | Ajustes › Documentos y envío › Correo saliente | Es cómo salen los documentos |
| Plan y facturación | — | `#settings/billing` | Se queda | Ajustes › Empresa › Plan y facturación | — |

## Ajustes › Contabilidad e impuestos

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Cuentas predeterminadas | — | `#settings/default-accounts` | Se queda | Ajustes › Contabilidad › Cuentas predeterminadas | — |
| Políticas contables | — | `#settings/accounting-policies` | Se queda | Ajustes › Contabilidad › Políticas contables | Sin el plazo de pago de clientes ni otras decisiones de Ventas (V-04) |
| Comprobantes fiscales | — | `#settings/fiscal` | Cambia de sitio | Impuestos › Comprobantes fiscales | Se trabaja todo el año: rangos y certificado vencen (V-04) |
| Facturación electrónica | — | `#settings/einvoicing-regime` | Cambia de sitio | Impuestos › Facturación electrónica | Junto al resto de los impuestos (V-04) |
| Retenciones | — | `#settings/withholding-regimes` | Cambia de sitio | Impuestos › Retenciones | Junto al resto de los impuestos (V-04) |
| Jurisdicciones fiscales | — | `#settings/tax-jurisdictions` | Cambia de sitio | Impuestos › Jurisdicciones fiscales | Junto al resto de los impuestos (V-04) |
| Numeración de documentos | — | `#settings/sequences` | Cambia de sitio | Ajustes › Documentos y envío › Numeración de documentos | Vale para todos los documentos, no solo para los contables (V-04) |

## Ajustes › Operaciones

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Cobranza | — | `#settings/collections` | Cambia de sitio | Ajustes › Ventas y caja › Recordatorios de cobro | Hoy se llama igual que Ventas › Cobranza (V-04) |
| Etiquetas de balanza | — | `#settings/scale-labels` | Cambia de sitio | Ajustes › Ventas y caja › Etiquetas de balanza | Es de la caja (V-04) |
| Aprobaciones | — | `#settings/approvals` | Cambia de sitio | Ajustes › Aprobaciones y automatización › Reglas de aprobación | Junto a los flujos, que también aprueban (V-03) |

## Ajustes › Usuarios y acceso

| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |
|---|---|---|---|---|---|
| Usuarios | — | `#settings/users` | Se queda | Ajustes › Usuarios y acceso › Usuarios | — |
| Roles y permisos | — | `#settings/roles` | Se queda | Ajustes › Usuarios y acceso › Roles y permisos | — |
| Política de seguridad | — | `#settings/security` | Se queda | Ajustes › Usuarios y acceso › Política de seguridad | — |
| Pista de auditoría | — | `#settings/audit-trail` | Se queda | Ajustes › Usuarios y acceso › Pista de auditoría | — |
| Inicio de sesión único (SSO) | — | `#settings/sso` | Se queda | Ajustes › Usuarios y acceso › Inicio de sesión único (SSO) | — |
| Integraciones | — | `#settings/integrations` | Cambia de sitio | Ajustes › Conexiones y datos › Integraciones | No es «usuarios y acceso» (V-05) |
| Inteligencia artificial | — | `#settings/ai` | Cambia de sitio | Ajustes › Conexiones y datos › Inteligencia artificial | No es «usuarios y acceso» (V-05) |
| Extensiones | — | `#settings/extensions` | Cambia de sitio | Ajustes › Conexiones y datos › Extensiones | No es «usuarios y acceso» (V-05) |

## Nuevas en el menú

| Sitio propuesto | Por qué |
|---|---|
| Ajustes › Documentos y envío › Diseño de documentos | El dueño que hoy no tienen las plantillas (V-01) |
| Tesorería › Efectivo › Transferencias entre cuentas | La API las registra y hoy ninguna pantalla lo ofrece (V-29) |
| Tesorería › Efectivo › Reglas de conciliación | Hoy se aplican y nadie las puede crear (V-27) |
| Tesorería › Catálogos › Cuentas bancarias | Hoy solo se llega desde «Tablero» |
| Ajustes › Conexiones y datos › Importar datos | Hoy solo se llega desde Integraciones y el plan de cuentas (V-29) |
| Ajustes › Conexiones y datos › Exportar datos | Hoy no la enlaza nadie (V-29) |
