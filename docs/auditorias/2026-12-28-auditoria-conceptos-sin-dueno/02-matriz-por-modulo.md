# Matriz por módulo

Todas las carpetas del servidor, todas las pantallas del cliente, sus piezas compartidas, la caja, las librerías y el motor de IA: qué
se miró en cada una y con qué veredicto. La escribe [`herramientas/matriz.py`](herramientas/matriz.py); las cifras salen de los
detectores y el veredicto, de leer el código. No se edita a mano: si aparece una carpeta nueva sin veredicto, el programa falla.

## Cómo leerla

- **Rutas**: las que tiene la carpeta y, entre paréntesis, las que no llama ninguna pantalla.
- **Columnas**: las que se miraron una por una y, entre paréntesis, las que ningún código del servidor lee después de escribirlas. **No son
  defectos por sí solas**: casi todas son trazas (quién, cuándo) o datos que la pantalla enseña. El veredicto dice cuáles sí lo son.
- **Campos**: los de una petición cuyo lector no encontró el detector; se miraron a mano.
- **Sin rastro**: tablas que deciden dinero, documentos o acceso y cuyo cambio no llega a la pista de auditoría ([SD-04](01-hallazgos.md#sd-04)).

## Resumen

- Servidor: 79 carpetas, 2,907 columnas de 273 entidades (656 sin lector: [la lista](evidencias/columnas-sin-lector.tsv)) y 994 rutas. **46 carpetas con algún hallazgo y 33 limpias.**
- Cliente: 31 pantallas o grupos de pantallas. **21 con algún hallazgo y 10 limpios.**

## Servidor

| Carpeta | Archivos | Rutas | Columnas | Campos | Sin rastro | Veredicto |
|---|---:|---:|---:|---:|---|---|
| `accounting` | 46 | 26 (7) | 61 (17) | 7 | — | [SD-20](01-hallazgos.md#sd-20): reglas de correspondencia entre libros con condiciones que nadie evalúa. Es de Contabilidad. |
| `accounts-payable` | 56 | 35 (3) | 114 (26) | 3 | — | [SD-02](01-hallazgos.md#sd-02): el pago no sabe a qué cuenta del proveedor va. [SD-05](01-hallazgos.md#sd-05): la factura recibida, la nota de débito y el pago leen al proveedor de hoy. [SD-07](01-hallazgos.md#sd-07): la antigüedad a una fecha usa el saldo de hoy. |
| `ai` | 73 | 71 (2) | 232 (39) | 16 | — | Limpio. Lo que figura sin lector son trazas del modelo y cifras que la pantalla enseña; los límites de gasto y retención sí se aplican (se copian a otro tipo antes de leerlos). |
| `analytical-reporting` | 6 | 3 (3) | — | — | — | [SD-14](01-hallazgos.md#sd-14): tres rutas sin pantalla. |
| `audit` | 15 | 7 | 30 (14) | 5 | — | [SD-04](01-hallazgos.md#sd-04): aquí vive la lista de lo que deja rastro. [SD-03](01-hallazgos.md#sd-03): `audit:approve_adjustment` no lo pide nadie. [SD-20](01-hallazgos.md#sd-20). |
| `auth` | 116 | 66 (3) | 78 (29) | 7 | `identity_providers` | [SD-17](01-hallazgos.md#sd-17): el tamaño de la empresa se pide al registrarse y nadie lo usa; un correo «sin verificar» no cambia nada. [SD-18](01-hallazgos.md#sd-18): una regla mira el nombre del rol. |
| `bi` | 6 | 1 (1) | 9 (8) | — | — | [SD-14](01-hallazgos.md#sd-14): su única ruta no la llama nadie, y la tabla de tiempo ya no se llena. |
| `budgets` | 10 | 8 | 7 | 3 | — | Limpio. |
| `cache` | 3 | — | — | — | — | Limpio: infraestructura, sin conceptos de la persona. |
| `chart-of-accounts` | 23 | 17 (7) | 42 (9) | 3 | — | [SD-20](01-hallazgos.md#sd-20): segmento «obligatorio», campos propios y versiones de jerarquía sin efecto. Es de Contabilidad. |
| `collections` | 12 | 8 (1) | 16 (2) | 2 | — | [SD-17](01-hallazgos.md#sd-17): el canal de un contacto de cobro se guarda y no se enseña ni se usa. |
| `common` | 68 | — | 1 | — | — | Limpio. El Excel que «se reconoce por el nombre» es el formato del archivo, no una decisión de negocio. |
| `compliance` | 8 | 7 | 15 (5) | — | — | Limpio: las columnas sin lector son el acuse y la dispensa, que la pantalla enseña. |
| `config` | 20 | — | — | — | — | [SD-03](01-hallazgos.md#sd-03): el rol de fábrica «Contador» incluye `bills:view`, que no abre nada. |
| `consolidation` | 10 | 5 (2) | 18 (12) | — | — | Limpio en lo suyo: la corrida guarda su resultado entero. [SD-20](01-hallazgos.md#sd-20): dos rutas de correspondencias sin pantalla. |
| `contracts` | 62 | — | — | — | — | Limpio: solo tipos y registros. |
| `control-plane` | 18 | 1 | 28 (5) | — | — | [SD-17](01-hallazgos.md#sd-17): el tope y el nivel de aislamiento de una celda no los escribe ni los lee nadie. |
| `core` | 1 | — | — | — | — | Limpio. |
| `currencies` | 28 | 23 (9) | 55 (13) | 3 | — | Limpio: trazas de cada consulta de tasas. Nueve rutas sin pantalla, casi todas de operación. |
| `customer-service` | 12 | 8 | 15 (3) | — | — | Limpio en columnas. El portal del cliente lo llama otro cliente. |
| `customers` | 29 | 23 (4) | 74 (17) | 1 | `customer_groups` | [SD-05](01-hallazgos.md#sd-05): el recibo lee al cliente de hoy. [SD-07](01-hallazgos.md#sd-07): antigüedad a una fecha. [SD-08](01-hallazgos.md#sd-08): el texto de las condiciones de pago. [SD-09](01-hallazgos.md#sd-09): el límite de crédito y el estado. [SD-14](01-hallazgos.md#sd-14): grupos sin pantalla. |
| `dashboard` | 8 | 11 | — | — | — | Limpio. |
| `data-transfer` | 6 | 6 | 12 (8) | — | — | Limpio: el resumen de cada importación lo enseña la pantalla. |
| `database` | 330 | — | — | — | — | Limpio. |
| `datasheets` | 13 | 11 (3) | 25 (9) | 1 | — | [SD-17](01-hallazgos.md#sd-17): etiquetas, formatos condicionales y nombres de rango se aceptan y se guardan sin que nada los enseñe. |
| `dimensions` | 9 | 9 (1) | 13 (1) | — | — | [SD-20](01-hallazgos.md#sd-20): una regla admite condiciones que nadie evalúa. «Obligatoria» sí funciona. |
| `documents` | 6 | 10 (1) | 10 (2) | — | — | **El caso de partida.** [SD-01](01-hallazgos.md#sd-01): plantillas que nada usa y carpeta buscada por nombre. [SD-12](01-hallazgos.md#sd-12): el archivo no guarda huella ni dictamen del antivirus. |
| `einvoicing` | 125 | 47 (1) | 241 (33) | 10 | `fiscal_document_ranges`, `fiscal_regime_settings`, `signing_certificates` | [SD-04](01-hallazgos.md#sd-04): cambiar el certificado de firma, el régimen o los rangos no deja rastro. Lo enviado a la autoridad sí está completo: es el buen modelo. |
| `extensions` | 18 | 9 (2) | 27 (5) | — | `plugin_tenant_consents` | Limpio, salvo [SD-04](01-hallazgos.md#sd-04) en los consentimientos. |
| `financial-reporting` | 6 | 4 | — | 4 | — | Limpio. |
| `fixed-assets` | 32 | 30 | 161 (28) | 14 | `fixed_asset_categories` | Las columnas sin lector son casi todas el detalle que enseña el expediente del activo. [SD-20](01-hallazgos.md#sd-20): las cuentas de baja de la categoría. [SD-04](01-hallazgos.md#sd-04) en las categorías. |
| `geo` | 3 | 1 | — | — | — | Limpio. |
| `hcm` | 11 | 15 (1) | 29 (8) | — | `departments` | [SD-02](01-hallazgos.md#sd-02): la cuenta del empleado. [SD-10](01-hallazgos.md#sd-10): tipo de contrato, centro de costo y responsable del departamento. |
| `health` | 2 | 3 | — | — | — | Limpio. |
| `i18n` | 11 | — | — | 5 | — | Limpio: el formato regional se usa entero. |
| `inbound-mail` | 7 | 10 | 25 (6) | — | `inbound_mailboxes` | Limpio, salvo [SD-04](01-hallazgos.md#sd-04) en los buzones. |
| `integrations` | 23 | 18 | 39 (5) | — | — | Limpio: los ocho eventos que se pueden elegir se emiten. |
| `intercompany` | 6 | 4 (4) | 15 (4) | — | — | [SD-14](01-hallazgos.md#sd-14): cuatro rutas y ninguna pantalla. |
| `inventory` | 56 | 42 (1) | 135 (20) | 7 | `product_categories`, `product_unit_conversions` | Limpio en columnas. [SD-05](01-hallazgos.md#sd-05): la transferencia lee los datos de hoy. [SD-04](01-hallazgos.md#sd-04) en categorías y conversiones. |
| `invoices` | 40 | 25 | 90 (11) | 1 | — | [SD-05](01-hallazgos.md#sd-05): la factura emitida cambia con los datos de la empresa. [SD-08](01-hallazgos.md#sd-08): no imprime las condiciones. [SD-11](01-hallazgos.md#sd-11): no guarda lo que envió. [SD-13](01-hallazgos.md#sd-13): motor propio, sin aislamiento. |
| `journal-entries` | 50 | 32 (7) | 79 (17) | 8 | — | [SD-03](01-hallazgos.md#sd-03): reversar pide el permiso de crear. [SD-14](01-hallazgos.md#sd-14): adjuntos y ajustes sin pantalla. [SD-20](01-hallazgos.md#sd-20): la marca de saldo de apertura. |
| `legal` | 5 | 2 | 4 (2) | — | — | Limpio. |
| `localization` | 41 | 17 (1) | 108 (43) | — | — | [SD-17](01-hallazgos.md#sd-17): `FiscalRegion`, `TaxScheme`, `CoaTemplate`, `TaxTemplate` y `ReportDefinition` no los lee nadie: el mercado los sustituyó (ya en FU-19). Las definiciones de tipos de documento sí se cumplen, leídas del mercado. |
| `mail` | 10 | — | — | — | — | [SD-13](01-hallazgos.md#sd-13): segundo entorno de Handlebars. [SD-11](01-hallazgos.md#sd-11): no queda constancia de lo enviado en el documento. |
| `manufacturing` | 17 | 19 (19) | 42 (19) | — | — | [SD-14](01-hallazgos.md#sd-14): 19 rutas y ninguna pantalla. [SD-17](01-hallazgos.md#sd-17): la capacidad y el costo por hora de un centro de trabajo no entran en ningún cálculo. |
| `markets` | 288 | — | — | — | — | Limpio. La expresión que busca «impuesto sobre la renta» en un nombre de cuenta solo produce un aviso. |
| `metrics` | 3 | 1 | — | — | — | Limpio. |
| `my-work` | 6 | 4 | — | — | — | Enseña el importe equivocado de [SD-06](01-hallazgos.md#sd-06); el defecto está en `workflow-engine`. |
| `notifications` | 13 | 4 | 11 (1) | 3 | — | Limpio. |
| `organizations` | 45 | 30 (1) | 141 (12) | 2 | `organizations`, `user_organizations` | [SD-04](01-hallazgos.md#sd-04): razón social, identificación y dirección cambian sin rastro. [SD-05](01-hallazgos.md#sd-05): de ahí salen los datos del emisor. [SD-15](01-hallazgos.md#sd-15). [SD-17](01-hallazgos.md#sd-17): `taxIdVerifiedAt` se escribe en tres sitios y no se lee. |
| `overview` | 6 | 3 | — | — | — | Limpio. |
| `payment` | 12 | 7 | 1 | — | — | Limpio. |
| `payroll` | 31 | 27 (1) | 119 (36) | 6 | `payroll_company_parameters` | [SD-02](01-hallazgos.md#sd-02): el pago no usa la cuenta del empleado. [SD-10](01-hallazgos.md#sd-10): el concepto dice a qué cuenta va y el asiento no lo mira. [SD-04](01-hallazgos.md#sd-04) en los parámetros de la empresa. |
| `pos` | 41 | 32 (3) | 145 (29) | — | `pos_scale_label_formats` | [SD-05](01-hallazgos.md#sd-05) solo por el emisor: la venta sí guarda al cliente. [SD-14](01-hallazgos.md#sd-14): ver y resolver el rechazo de una venta no tiene pantalla. [SD-04](01-hallazgos.md#sd-04) en los formatos de balanza. |
| `price-lists` | 9 | 6 | 11 | 1 | `price_list_items` | [SD-04](01-hallazgos.md#sd-04): cambiar un precio de lista no deja rastro. [SD-15](01-hallazgos.md#sd-15): un precio no se puede dejar programado. |
| `procurement` | 44 | 50 (1) | 159 (44) | 4 | `purchase_agreements`, `replenishment_agent_settings` | [SD-05](01-hallazgos.md#sd-05) y [SD-11](01-hallazgos.md#sd-11): orden, solicitud de cotización y recepción leen al proveedor de hoy y no se imprimen. [SD-17](01-hallazgos.md#sd-17): la fecha límite de respuesta no limita. |
| `projects` | 12 | 13 (12) | 18 (7) | — | — | [SD-14](01-hallazgos.md#sd-14): doce de sus trece rutas no tienen pantalla. |
| `push-notifications` | 6 | 2 (1) | 4 (2) | 1 | — | Limpio: las columnas son las llaves que usa la librería de envío. |
| `queues` | 1 | — | — | — | — | Limpio. |
| `reconciliation` | 25 | 27 (5) | 65 (12) | 1 | `reconciliation_account_settings`, `reconciliation_settings` | Limpio en columnas. [SD-14](01-hallazgos.md#sd-14): las reglas no tienen pantalla (V-27). [SD-04](01-hallazgos.md#sd-04) en sus ajustes. |
| `relationship-map` | 8 | 3 | — | — | — | Limpio. |
| `reports` | 8 | 3 (1) | 5 (3) | 4 | — | [SD-03](01-hallazgos.md#sd-03): `reports:view_sales` abre el menú y la puerta pide otro. [SD-14](01-hallazgos.md#sd-14): `POST /reports/generate` acepta un formato y siempre responde JSON. |
| `roles` | 11 | 6 | 5 | — | — | [SD-03](01-hallazgos.md#sd-03): el editor ofrece ocho casillas sin efecto. [SD-18](01-hallazgos.md#sd-18): copiar un rol escribe «(Copia)» en español. |
| `saas` | 27 | 2 | 23 (1) | — | — | Limpio: las 12 funciones y los 7 límites del plan tienen al menos una puerta que los aplica. |
| `sales` | 18 | 15 (4) | 53 (16) | — | — | [SD-05](01-hallazgos.md#sd-05) y [SD-11](01-hallazgos.md#sd-11): la cotización lee al cliente de hoy y no se imprime. [SD-14](01-hallazgos.md#sd-14): prospectos y oportunidades sin pantalla. |
| `sales-figures` | 2 | — | — | — | — | Limpio. |
| `search` | 4 | 1 | — | — | — | Limpio. |
| `security` | 15 | — | — | — | — | Limpio. |
| `shared` | 79 | 5 (1) | 18 (3) | — | — | Limpio. |
| `storage` | 11 | 1 | 5 (1) | — | — | [SD-12](01-hallazgos.md#sd-12): guarda bytes, no archivos: quién lo subió, su huella y si se analizó lo anota (o no) cada módulo. |
| `suppliers` | 16 | 11 | 29 (8) | — | `supplier_bank_accounts` | [SD-02](01-hallazgos.md#sd-02) y [SD-04](01-hallazgos.md#sd-04): la cuenta bancaria del proveedor, que además cambia sin rastro. El bloqueo de un proveedor sí funciona: es el buen modelo para [SD-09](01-hallazgos.md#sd-09). |
| `supply-chain` | 15 | 13 (7) | 38 (7) | — | — | [SD-14](01-hallazgos.md#sd-14): las ubicaciones no tienen pantalla. |
| `taxes` | 7 | 5 | 8 (1) | — | — | Limpio. |
| `treasury` | 19 | 17 | 43 (13) | — | — | Limpio en lo suyo. [SD-20](01-hallazgos.md#sd-20): el IBAN y el SWIFT de la cuenta propia solo se enseñan. |
| `units-of-measure` | 7 | 5 | 9 (3) | — | `tenant_units_of_measure` | Limpio, salvo [SD-04](01-hallazgos.md#sd-04). |
| `users` | 29 | 35 (4) | 62 (15) | 2 | `user_roles` | [SD-04](01-hallazgos.md#sd-04): dar o quitar un rol no deja rastro. [SD-17](01-hallazgos.md#sd-17): puesto, departamento y correo verificado. |
| `websockets` | 4 | — | — | — | — | Limpio. |
| `workflow-engine` | 29 | 24 (2) | 57 (9) | 5 | — | [SD-06](01-hallazgos.md#sd-06): el importe de una aprobación se elige por cómo se llama la variable. Todas las opciones de los nodos se aplican, y las definiciones tienen versión: es el buen modelo. |
| `workflows` | 11 | 8 (4) | 28 (13) | — | `approval_policies` | [SD-04](01-hallazgos.md#sd-04): crear, cambiar o borrar una política de aprobación no deja rastro. |

## Cliente web, pantalla por pantalla

| Carpeta | Archivos | Veredicto |
|---|---:|---|
| `features/accounting` | 119 | [SD-20](01-hallazgos.md#sd-20). |
| `features/accounts-payable` | 30 | [SD-02](01-hallazgos.md#sd-02): la pantalla de pago no nombra la cuenta de destino. [SD-19](01-hallazgos.md#sd-19): un método sin uso. |
| `features/ai` | 38 | Limpio. El informe del gerente se imprime con `window.print()` ([SD-13](01-hallazgos.md#sd-13)). |
| `features/approvals` | 2 | [SD-06](01-hallazgos.md#sd-06): enseña el importe equivocado. |
| `features/auth` | 47 | [SD-17](01-hallazgos.md#sd-17): pide el tamaño de la empresa. |
| `features/company-unavailable` | 2 | Limpio. |
| `features/contacts` | 13 | [SD-02](01-hallazgos.md#sd-02), [SD-08](01-hallazgos.md#sd-08): los dos formularios donde se escriben los datos que nadie usa. |
| `features/customer-receipts` | 4 | [SD-11](01-hallazgos.md#sd-11): el recibo no se imprime ni se envía. |
| `features/dashboard` | 14 | Limpio. |
| `features/data-exports` | 3 | Limpio. |
| `features/data-imports` | 2 | Limpio: mira la extensión del archivo, que es lo correcto. |
| `features/datasheets` | 9 | [SD-17](01-hallazgos.md#sd-17). |
| `features/documents` | 3 | [SD-01](01-hallazgos.md#sd-01): la pestaña «Plantillas» y su columna. |
| `features/extensions` | 5 | [SD-19](01-hallazgos.md#sd-19): un método sin uso. |
| `features/global-search` | 2 | [SD-19](01-hallazgos.md#sd-19): un método sin uso. |
| `features/hcm` | 7 | [SD-02](01-hallazgos.md#sd-02) y [SD-10](01-hallazgos.md#sd-10): cuenta, tipo de contrato y centro de costo. [SD-19](01-hallazgos.md#sd-19). |
| `features/inbound-mail` | 6 | Limpio. |
| `features/inventory` | 35 | Limpio. |
| `features/invoices` | 13 | [SD-13](01-hallazgos.md#sd-13): el Excel se arma dentro de la pantalla. [SD-11](01-hallazgos.md#sd-11): no dice si se envió ni a quién. |
| `features/legal` | 2 | Limpio. |
| `features/masters` | 30 | [SD-08](01-hallazgos.md#sd-08): la pantalla de condiciones agrupa clientes por un texto libre. |
| `features/notifications` | 2 | Limpio. |
| `features/overview` | 3 | [SD-06](01-hallazgos.md#sd-06): repite el importe equivocado. |
| `features/payroll` | 12 | [SD-10](01-hallazgos.md#sd-10): el concepto no ofrece la cuenta que su propio comentario promete. |
| `features/purchasing` | 32 | [SD-11](01-hallazgos.md#sd-11): orden y solicitud se marcan como enviadas; la pantalla ya lo dice con honradez. [SD-19](01-hallazgos.md#sd-19): dos métodos sin uso. |
| `features/relationship-map` | 5 | Limpio. |
| `features/reports` | 19 | [SD-03](01-hallazgos.md#sd-03) (el menú pregunta por otro permiso) y [SD-07](01-hallazgos.md#sd-07) (dice que hay que investigar una diferencia que no existe). |
| `features/sales` | 13 | [SD-11](01-hallazgos.md#sd-11): la cotización no se imprime. |
| `features/settings` | 119 | [SD-03](01-hallazgos.md#sd-03) (casillas de permisos) y [SD-04](01-hallazgos.md#sd-04) (la pista de auditoría). La marca de la empresa es honrada: dice que solo el logo va a los documentos. [SD-19](01-hallazgos.md#sd-19). |
| `features/unauthorized` | 2 | Limpio. |
| `features/workflow` | 27 | [SD-19](01-hallazgos.md#sd-19): una salida sin oyente. El nombre `dato1` lo pone y lo lee el propio diseñador. |

## Lo compartido y las otras aplicaciones

| Parte | Archivos | Veredicto |
|---|---:|---|
| Cliente · `core/` | 206 | [SD-03](01-hallazgos.md#sd-03): el manifiesto de Análisis pide `reports:view_sales`. [SD-19](01-hallazgos.md#sd-19): ocho métodos de servicios sin uso. |
| Cliente · `layout/` | 14 | [SD-16](01-hallazgos.md#sd-16): Ayuda, tres entradas de comentarios y dos atajos que anuncian algo que no existe. |
| Cliente · `shared/` | 198 | Limpio: ninguna entrada de un componente queda sin enlazar. [SD-19](01-hallazgos.md#sd-19): dos salidas y cuatro métodos sin uso. |
| Caja (`apps/pos`) | 69 | [SD-05](01-hallazgos.md#sd-05) por el emisor. [SD-19](01-hallazgos.md#sd-19): una salida y un método sin uso. |
| Librerías (`libs/shared`) | 153 | Limpio. El generador del e-CF compara nombres de etiquetas del esquema oficial: es su trabajo. |
| Motor de IA (`apps/ai-engine`) | 21 | Limpio: ningún campo de petición ni ajuste sin lector. |
