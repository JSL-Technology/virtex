# Hallazgos

Veinte hallazgos: 7 altos, 9 medios y 4 bajos. Cada cita se volvió a leer el 28-12-2026 sobre `12ec5bd51`. Las líneas son de
`apps/backend/api/src/app/` (servidor) o de `apps/core/client-web/src/app/` (cliente), salvo que se diga otra cosa. **[PC]** marca lo que
hay que verificar con contador o abogado local.

Las siete preguntas (P-1 a P-7) están en el [README](README.md#la-pregunta). Los códigos H, V y T son de la
[auditoría de responsabilidades](../2026-12-21-auditoria-responsabilidades-modulos/README.md); los FU, de la de
[fuente única de verdad](../2026-12-27-auditoria-fuente-unica-de-verdad/README.md).

| | Gravedad | Qué | Se corrige en |
|---|---|---|---|
| [SD-01](#sd-01) | Alta | Las «plantillas» del repositorio no generan nada | Bloque 6 |
| [SD-02](#sd-02) | Alta | La cuenta donde se le paga al proveedor y al empleado no la lee nadie al pagar | Bloque 9 |
| [SD-03](#sd-03) | Alta | Ocho permisos que se conceden y no hacen nada | Bloque 5 |
| [SD-04](#sd-04) | Alta | Cambios delicados que no dejan rastro | Bloque 5 |
| [SD-05](#sd-05) | Alta | Un documento emitido cambia cuando cambian los datos de la empresa | Bloque 6 |
| [SD-06](#sd-06) | Alta | El importe que ve quien aprueba se elige por cómo se llama la variable | ✔ [Corregido](04-registro-de-correcciones.md) |
| [SD-07](#sd-07) | Alta | La antigüedad «a una fecha» suma los saldos de hoy | ✔ [Corregido](04-registro-de-correcciones.md) |
| [SD-08](#sd-08) | Media | Las condiciones de pago del cliente no se imprimen, y el código dice que sí | Etapa 6 (FU-18) |
| [SD-09](#sd-09) | Media | El límite de crédito y el estado del cliente no gobiernan nada | Etapa 6 (FU-43) |
| [SD-10](#sd-10) | Media | Tres datos de nómina y personal que se piden y no se usan | Etapa 6 |
| [SD-11](#sd-11) | Media | Casi ningún documento se puede imprimir ni enviar, y lo enviado no se anota | Bloque 6 |
| [SD-12](#sd-12) | Media | Un archivo se describe en ocho sitios y en ninguno consta si se analizó | Bloque 6 |
| [SD-13](#sd-13) | Media | Generar un documento no tiene dueño | Bloque 6 |
| [SD-14](#sd-14) | Media | Funciones del servidor sin pantalla | Bloque 9 |
| [SD-15](#sd-15) | Media | Configuración sin vigencia ni versión | Bloques 5 y 6 |
| [SD-20](#sd-20) | Media | Lo mismo en Contabilidad | Su sesión |
| [SD-16](#sd-16) | Baja | Ayuda, comentarios y dos atajos que anuncian algo que no existe | Bloque 8 |
| [SD-17](#sd-17) | Baja | Datos que se piden o se guardan sin lector | FU-19 y FU-21 |
| [SD-18](#sd-18) | Baja | Nombres que deciden | Bloque 5 |
| [SD-19](#sd-19) | Baja | Piezas del cliente que nadie usa | FU-53 |

---

<a id="sd-01"></a>
## SD-01 · Las «plantillas» del repositorio no generan nada

**Alta · P-1, P-2 y P-3 · ya visto como V-01; vuelto a comprobar hoy: sigue igual.** Es el caso del que parten los dos documentos.

Al subir un archivo se puede decir que es una plantilla de factura, de cotización o de orden de compra. El archivo se guarda en una carpeta
«Plantillas», lleva su etiqueta y tiene su pestaña. Ninguna factura, cotización ni orden lo usa jamás.

- `documents/entities/document-node.entity.ts:82-92`: el propio código lo dice. El tipo es una etiqueta, «there is nothing else it could
  honestly be until the product has a template engine, which it does not».
- `DocumentNode.templateType` se escribe en 4 sitios y no lo lee ninguno fuera de su propia lista.
- `documents/documents.service.ts:41`: `TEMPLATES_FOLDER_NAME = 'Plantillas'`. La carpeta se busca **por ese nombre** (`:276-289`). Si alguien
  la renombra, la siguiente plantilla crea otra.
- `libs/shared/locales/src/base/documents.json:113`: el selector de un archivo cualquiera empieza por «No es plantilla».

| | |
|---|---|
| ![Una plantilla de factura subida, con su etiqueta, que ningún documento usa](capturas/sd-01-plantilla-de-factura-que-nadie-usa.png) | ![Tras renombrar la carpeta aparecen dos: la renombrada y una nueva «Plantillas»](capturas/sd-01-dos-carpetas-de-plantillas.png) |

**Solución de raíz.** Separar tres cosas que hoy son una: el archivo (registro único de archivos), el diseño de un documento (con versiones,
publicación y asignación) y el documento emitido (inmutable). Es la [plataforma documental](../../plataforma/plataforma-documental/README.md).
El repositorio pierde la etiqueta, la carpeta y la pestaña; lo que ya esté marcado se ofrece como borrador de un diseño.

**Qué impide que vuelva.** El tipo desaparece del contrato compartido (`company-files.contract.ts`), así que no compila. Y el control de
columnas sin lector ([evidencias](evidencias/columnas-sin-lector.tsv)) pasa a ser el verificador `verify:unused-schema` que ya pide FU-19.

---

<a id="sd-02"></a>
## SD-02 · La cuenta donde se le paga al proveedor y al empleado no la lee nadie al pagar

**Alta · P-1 y P-7 · nuevo.**

La ficha del proveedor tiene «Cuentas bancarias», con esta frase: «Donde se le paga. El número se guarda cifrado y solo se muestran sus cuatro
últimos dígitos; cambiarlas pide confirmar tu identidad». Hay cifrado, dígito de control, contraseña y una cuenta «Predeterminada». Al pagar,
nada de eso interviene: el pago solo sabe de qué cuenta **sale** el dinero.

- `suppliers/supplier-bank-accounts.service.ts` es el único archivo que toca esa tabla.
- `accounts-payable/` no la nombra: ni el pago, ni el lote de pagos, ni su aprobación dicen a qué cuenta va el dinero.
- El empleado igual: `hcm/dto/create-employee.dto.ts:96` («Bank account for the wage payment») y `payroll/services/payroll-run.service.ts:455-513`,
  que registra el pago de la nómina usando solo la cuenta propia.
- No existe un archivo de pagos para el banco, que es donde ese dato haría falta.

| | |
|---|---|
| ![La cuenta del proveedor, con la promesa de que ahí se le paga](capturas/sd-02-cuenta-bancaria-del-proveedor.png) | ![El pago al mismo proveedor: pide de dónde sale el dinero y no dice a dónde va](capturas/sd-02-pago-sin-la-cuenta-del-proveedor.png) |
| ![La cuenta del empleado, que la nómina tampoco usa](capturas/sd-02-cuenta-bancaria-del-empleado.png) | |

**Por qué es alta.** Cambiar la cuenta de un proveedor es el fraude de pagos más conocido. Aquí hay dos riesgos: quien paga copia el número de
otro sitio, porque la pantalla no se lo da; y el cambio de cuenta no deja rastro ([SD-04](#sd-04)). NetSuite, por ejemplo, exige que otra
persona apruebe el cambio de datos bancarios de un proveedor y bloquea los pagos mientras tanto
([Oracle](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1006112830.html)).

**Solución de raíz.** (1) El pago guarda la cuenta de destino tal como era: banco, últimos cuatro dígitos y huella del número. (2) La pantalla
de pago la enseña, y quien aprueba la ve. (3) Un cambio de cuenta deja rastro, avisa y pasa por el motor de aprobaciones que ya existe
([ADR-0031](../../arquitectura/adr/0031-un-solo-motor-de-procesos.md)). (4) El archivo de pagos por banco se genera desde ahí.

**Qué impide que vuelva.** La columna del pago es obligatoria cuando el medio es transferencia, con una restricción en la base.

---

<a id="sd-03"></a>
## SD-03 · Ocho permisos que se conceden y no hacen nada

**Alta · P-1 · nuevo.** El editor de roles ofrece 170 permisos. Ninguna ruta del servidor pide estos ocho
([lista completa](evidencias/permisos-sin-efecto.txt)):

| Permiso | Lo que cree quien lo marca | Lo que pasa |
|---|---|---|
| `bills:view`, `bills:create`, `bills:edit`, `bills:approve` | Podrá ver y aprobar facturas de compra | 403: la ruta pide los permisos de cuentas por pagar. El rol de fábrica «Contador» lleva `bills:view` (`config/roles.config.ts:65`) |
| `reports:view_sales` | Podrá ver el reporte de ventas | El menú se abre (`core/modules/manifests/analisis.manifest.ts:95`) y la puerta responde 403: `reports/reports.controller.ts:46-67` pide `reports:view_financial` |
| `journal_entries:reverse` | **Quitándolo, nadie podrá reversar asientos** | Reversar pide el permiso de crear (`journal-entries/journal-entries.controller.ts:95-98`): lo hace cualquiera que registre asientos |
| `audit:approve_adjustment` | Separa a quien propone un ajuste de quien lo aprueba | No separa nada |
| `reports:builder_manage` | Podrá diseñar reportes | No hay diseñador de reportes |

| | |
|---|---|
| ![Las casillas en el editor de roles](capturas/sd-06-permisos-que-nadie-pide.png) | ![Una persona con esos permisos abre la pantalla y recibe «no tienes permiso»](capturas/sd-06-permiso-que-abre-una-puerta-cerrada.png) |

**Por qué es alta.** El tercero es peor que una casilla inútil: quien administra cree haber aplicado una segregación de funciones que no existe.

**Solución de raíz.** Cada permiso se aplica o se retira, con su migración. Los de compras y reportes van con V-07 y V-19 (Bloque 5); los de
asientos y auditoría son de la sesión de Contabilidad.

**Qué impide que vuelva.** Un verificador: todo permiso del catálogo lo pide al menos una ruta. `tools/verify/support/api-routes.mjs` ya lee
permisos y rutas; falta la comparación, que es [`herramientas/permisos-sin-efecto.mjs`](herramientas/permisos-sin-efecto.mjs).

---

<a id="sd-04"></a>
## SD-04 · Cambios delicados que no dejan rastro

**Alta · P-6 · nuevo como conjunto.** Una empresa tiene 203 tablas. La lista de lo que deja rastro (`AUDITED_TABLES`, en
`audit/financial-audit.subscriber.ts`) tiene 50. El resto no falla ni avisa: simplemente no está
([detalle](evidencias/rastro.txt)).

Probado en vivo, en este orden: crear, cambiar y borrar una política de aprobación; cambiar dos veces la dirección de la empresa; cambiar un
cliente. En la pista de auditoría apareció **una** línea: la del cliente. Antes, cambiar la cuenta de un proveedor y el rol de una persona
tampoco dejó ninguna.

![La pista de auditoría después de cinco cambios: solo consta el del cliente](capturas/sd-09-cambios-que-no-constan.png)

Lo que hoy cambia sin rastro y decide dinero, documentos o acceso:

| Qué | Tablas |
|---|---|
| Quién puede hacer qué | `user_roles` (`users/users.service.ts:325`), `user_organizations`, `identity_providers`, `plugin_tenant_consents` |
| Quién tiene que aprobar | `approval_policies` y sus pasos (`workflows/workflows.service.ts:151-167`) |
| A dónde va el dinero | `supplier_bank_accounts` |
| Qué dice el documento | `organizations` (razón social, identificación, dirección), `fiscal_document_ranges`, `fiscal_regime_settings`, `signing_certificates` |
| Cuánto se cobra o se paga | `price_list_items`, `customer_groups`, `purchase_agreements`, `payroll_company_parameters` |
| Cómo se cuenta | `tenant_units_of_measure`, `product_unit_conversions`, `product_categories`, `fixed_asset_categories`, `pos_scale_label_formats` |
| Procesos automáticos | `reconciliation_settings`, `reconciliation_account_settings`, `replenishment_agent_settings`, `inbound_mailboxes` |

Hay algo más en las políticas de aprobación, leído en el código y no probado en vivo: el motor guarda una versión nueva cuando se envía **el
siguiente documento** (`workflows.service.ts:240`, `workflow-engine/workflow-definitions.service.ts:182-211`). Esa versión lleva el nombre de quien envió el
documento, no el de quien cambió la regla.

**Lo que ya está bien y no hay que tocar.** El PR #196 (otra sesión) trae la mitad de la solución: la base captura los cambios de las
tablas auditadas con disparadores, también los que se hacen fuera de la aplicación. No hay que construir otro mecanismo. Pero su alcance es la misma
lista, y dice expresamente que `organizations` queda fuera.

**Solución de raíz.** Darle la vuelta a la lista: toda tabla de una empresa deja rastro **o declara por qué no**. La lista de tablas ya existe
(`shared/tenancy/tenant-table-classification.ts`); se le añade ese dato. Con `user_roles` se registra quién, a quién, qué rol y en qué empresa.

**Qué impide que vuelva.** La prueba que ya compara esa clasificación con la base falla si una tabla nueva no lo declara.

---

<a id="sd-05"></a>
## SD-05 · Un documento emitido cambia cuando cambian los datos de la empresa

**Alta · P-5 · amplía H-03, que sigue abierto.** Se cambió la dirección de la empresa y se volvió a abrir la factura B0200000001, emitida el
20-12-2026. Imprime la dirección nueva.

![La misma factura emitida, antes y después de cambiar la dirección de la empresa](capturas/sd-04-la-misma-factura-con-dos-direcciones.png)

- `invoices/invoices.service.ts:2586-2601` lee la empresa y su formato en el momento de imprimir.
- **Ningún documento guarda al emisor.** Al receptor lo guardan tres: la factura, la venta de caja y el recibo de nómina.
- No lo guardan: cotización, recibo de cobro, orden de compra, solicitud de cotización, recepción, devolución al proveedor, factura recibida,
  nota de débito, pago, lote de pagos, acuerdo de compra y transferencia entre almacenes. Si el tercero cambia de nombre, el documento de hace un año también.

[ADR-0030](../../arquitectura/adr/0030-documento-emitido-inmutable-y-redondeo-unico.md) ya dice que un documento emitido es una instantánea
inmutable, y la base lo impone para los importes y el cliente. El emisor quedó fuera. En un documento fiscal esto es además un problema de
conservación **[PC]**.

**Solución de raíz.** En la misma transacción que emite, el documento guarda a las dos partes como estaban. Con la plataforma documental se
guarda además el archivo final con su huella; reimprimir entrega ese archivo. Las dos cosas hacen falta: la instantánea es el dato y el archivo es la prueba.

**Qué impide que vuelva.** El disparador de inmutabilidad se extiende a las columnas nuevas. Y una prueba por tipo de documento: emitir, cambiar
empresa y tercero, reimprimir y comparar.

---

<a id="sd-06"></a>
## SD-06 · El importe que ve quien aprueba se elige por cómo se llama la variable

**Alta · P-3 · nuevo.** `workflow-engine/workflow-approval.source.ts:38`:

```ts
const amount = task.facts.find((fact) => fact.type === 'number' && /amount|total|monto|importe/i.test(fact.name));
```

El primer número cuyo nombre contenga una de esas palabras es «el importe». En un proceso con `totalDias = 12` y `costoDelViaje = 185000`, la bandeja de
aprobaciones dice **RD$12.00**. La moneda se busca igual, por `/currency/i`.

![La bandeja enseña RD$12.00 en un viaje que cuesta 185,000](capturas/sd-05-importe-elegido-por-el-nombre.png)

**Solución de raíz.** El dato ya tiene tipo (`number`). Falta el tipo «importe», con su moneda: quien diseña el proceso dice cuál es el importe que se
aprueba, el verificador del diseño exige uno como máximo y la bandeja lo lee por su identificador. Si no hay ninguno, no se enseña ninguno.

**Qué impide que vuelva.** Una regla en `verify:single-source` que no permite decidir con una expresión sobre `.name` fuera de los formatos técnicos
([`decisiones-por-texto.cjs`](herramientas/decisiones-por-texto.cjs) ya los encuentra).

---

<a id="sd-07"></a>
## SD-07 · La antigüedad «a una fecha» suma los saldos de hoy

**Alta · P-5 · nuevo: no estaba en ninguna auditoría anterior.** El reporte de cuentas por cobrar por antigüedad deja elegir la fecha. Usa la tasa de
esa fecha y la cuenta de control de esa fecha, pero el saldo **actual** de cada factura.

| Fecha pedida | Suma del reporte | Cuenta de control | Diferencia |
|---|---:|---:|---:|
| Hoy, 28-12-2026 | 1,470.00 | 1,470.00 | 0.00 |
| 24-12-2026 | 1,470.00 | 1,770.00 | **−300.00** |

Los 300 son los cobros del 25 y del 26. El 24 todavía se debían. La pantalla lo presenta como un descuadre: «El submayor no cuadra con la
cuenta de control. Hay que investigar la diferencia». No hay nada que investigar; el reporte está mal.

![Antigüedad al 24-12-2026: 300 de diferencia que no existen](capturas/sd-08-antiguedad-de-un-dia-pasado.png)

- `customers/customer-payments.service.ts:709-790`: `RECEIVABLES.whereOwed()` elige lo que se debe **ahora** y se suma `invoice.balance`.
- `accounts-payable/accounts-payable.service.ts:1919-1994`: lo mismo con los proveedores.
- También cuenta facturas emitidas después de la fecha pedida, y olvida las que se debían y ya se pagaron.

**Solución de raíz.** El saldo a una fecha es otra cuenta: emitido hasta la fecha, menos cobros, notas y aplicaciones hasta la fecha. Se escribe una
sola vez, en `shared/database/owed-documents.ts`, que ya es el dueño de «qué se debe», y la usan los dos reportes (con FU-43).

**Qué impide que vuelva.** Una prueba que, para varias fechas pasadas, exige que el submayor sea igual a la cuenta de control.

---

<a id="sd-08"></a>
## SD-08 · Las condiciones de pago del cliente no se imprimen, y el código dice que sí

**Media · P-1 y P-7 · nuevo; va con FU-18.** `features/contacts/customer-form/customer-form.page.html:159` explica el campo así: «el texto es lo que se
imprime en la factura». `invoices/templates/invoice-document.hbs` no lo nombra. Solo lo lee la pantalla de condiciones de pago, que agrupa clientes por ese texto
libre: «Net 30» y «30 días» son dos condiciones.

| | |
|---|---|
| ![Las condiciones escritas en la ficha del cliente](capturas/sd-03-terminos-de-pago-del-cliente.png) | ![La factura de ese cliente, sin ellas](capturas/sd-03-factura-sin-los-terminos.png) |

**Solución de raíz.** Una condición de pago es un registro (nombre, días, descuento por pronto pago), no un texto. El cliente apunta a ella, el
documento la guarda al emitirse y la imprime.

---

<a id="sd-09"></a>
## SD-09 · El límite de crédito y el estado del cliente no gobiernan nada

**Media · P-1 · nuevo.**

- `customers.creditLimit`: ninguna pantalla ni ruta lo escribe, nadie lo compara al facturar y el asistente lo contesta como si valiera
  (`customers/customers.copilot-tools.ts:38`).
- El estado «En espera» (`ON_HOLD`) no lo usa nadie. «Inactivo» solo quita al cliente de la lista de elegir (`customers/customer-choices.service.ts:15`): la API acepta
  facturarle (`invoices/invoices.service.ts:908,1021`).

Con los proveedores ya está bien resuelto: `suppliers/contracts/open-supplier.ts` se aplica al crear órdenes, facturas y pagos. Es el modelo a copiar.

**Solución de raíz.** Límite por cliente y por empresa, en moneda de los libros, comparado al emitir contra lo que debe hoy, con aviso o bloqueo según se configure y con
permiso para pasar por encima. Y un único `customerIsOpen`, gemelo del de proveedores.

---

<a id="sd-10"></a>
## SD-10 · Tres datos de nómina y personal que se piden y no se usan

**Media · P-1 · nuevo.**

- **La cuenta contable de un concepto de nómina** (`payroll/entities/payroll-concept.entity.ts:59-61`). El asiento usa solo las cuentas generales de la
  empresa (`payroll/services/payroll-accounting.service.ts:133-150`). Quien le asigne una cuenta propia a un bono creerá que va ahí.
- **El tipo de contrato** (`hcm/dto/create-employee.dto.ts:151`). Se elige entre indefinido, temporal y otros, y la liquidación no lo mira
  (`payroll/services/severance.service.ts`): un contrato por obra se liquida como uno indefinido **[PC]**.
- **El centro de costo y el responsable de un departamento** (`features/hcm/departments/departments.page.html:42,62`). La nómina no reparte el gasto por centro
  y ninguna aprobación busca al responsable.

**Solución de raíz.** Usarlos, porque los tres son normales en una nómina: la cuenta del concepto con la general como respaldo; reglas de liquidación por tipo de contrato, en el
módulo del mercado; el centro como dimensión del asiento, y el responsable como destinatario posible en el motor de aprobaciones.

---

<a id="sd-11"></a>
## SD-11 · Casi ningún documento se puede imprimir ni enviar, y lo enviado no se anota

**Media · P-4 y P-7 · amplía H-06, que sigue abierto.** Solo la factura tiene PDF y correo. Cotización, orden de compra, solicitud de cotización, recibo de cobro, estado de
cuenta, recibo de nómina y constancia de retención, no. La cotización, la orden y la solicitud se «marcan como enviadas», y la pantalla lo dice con honradez.

Cuando sí se envía (`POST /invoices/:id/send`), la factura no guarda a quién, cuándo ni qué archivo. Si el cliente dice que no la recibió, no hay qué mirar.

**Solución de raíz.** Un solo punto de salida para todos los documentos, con su historial de entregas: destinatario, canal, momento, archivo exacto y resultado.

---

<a id="sd-12"></a>
## SD-12 · Un archivo se describe en ocho sitios y en ninguno consta si se analizó

**Media · P-4 · es H-05, que sigue abierto.** `document_nodes`, `journal_entry_attachments`, `proposed_adjustment_evidence`, `vendor_bill_attachments`, `product_images`,
`organizations.logo_storage_key`, `users.avatar_storage_key` y `inbound_messages.attachments`. Solo dos guardan la huella SHA-256.

El antivirus sí actúa antes de guardar, y si no responde no se guarda nada (`common/uploads/scanning/`). Lo que falta es la constancia: con qué firmas se analizó y
cuándo. Si mañana aparece una firma nueva, no hay cómo saber qué archivos volver a mirar.

**Solución de raíz.** Un registro de archivos de la plataforma, con llave, tamaño, tipo real, huella, dictamen, versión de las firmas y fecha. Los ocho sitios apuntan a él.

---

<a id="sd-13"></a>
## SD-13 · Generar un documento no tiene dueño

**Media · P-4 · amplía V-01 y H-04, que siguen abiertos.** Hoy hay seis maneras de sacar un documento:

| Cómo | Dónde |
|---|---|
| Handlebars y Chromium | `invoices/services/invoice-renderer.service.ts` |
| Otro entorno de Handlebars | `mail/` (17 plantillas) |
| Excel armado **dentro de una pantalla** | `features/invoices/detail/detail.page.ts:763-770` |
| `window.print()` | `features/ai/manager-report/manager-report.page.ts:104` |
| Reglas de impresión propias en tres pantallas | `manager-report.page.scss:21`, `relationship-map.page.scss:845`, `balance-sheet.page.scss:9` |
| Órdenes a la impresora térmica | La caja (correcto: trabaja sin conexión) |

El Chromium que hace el PDF arranca con `--no-sandbox` (`invoice-renderer.service.ts:561`), con JavaScript encendido y sin filtro de red. Hoy es aceptable porque la plantilla es
nuestra. La documentación de Puppeteer lo permite solo «if you absolutely trust the content» ([pptr.dev](https://pptr.dev/troubleshooting)): **no se puede aceptar la
plantilla de un cliente sin cerrar esto antes.**

**Solución de raíz.** Un módulo de generación, el único que puede importar Handlebars, Puppeteer y ExcelJS, con el navegador aislado.

---

<a id="sd-14"></a>
## SD-14 · Funciones del servidor sin pantalla

**Media · P-1 · amplía V-27 y V-29.** De 994 rutas, 807 las llama la web o la caja, 57 las llama otro sistema o el navegador y **130 no las llama nadie**
([lista](evidencias/rutas-sin-pantalla.txt)). Las que forman una función entera:

| Función | Rutas | Qué pierde la persona |
|---|---:|---|
| Manufactura | 19 | Listas de materiales, órdenes y centros de trabajo |
| Proyectos, tareas y horas | 12 | Todo menos la lista de elegir proyecto |
| Prospectos y oportunidades | 4 | El CRM |
| Ubicaciones de almacén | 4 | Dónde está la mercancía |
| Grupos de clientes | 4 | No se pueden crear, y ningún cliente puede pertenecer a uno (`customers.groupId` no tiene lector) |
| Intercompañía | 4 | Operaciones entre empresas propias |
| Reglas de conciliación | 4 | Conciliar sola una comisión repetida (V-27) |
| Adjuntos de un asiento | 4 | De Contabilidad |
| Rechazo de un comprobante de caja | 3 | La venta rechazada se vuelve a emitir desde la caja; **la nota de crédito de una devolución rechazada, desde ninguna pantalla** (`pos/pos.controller.ts:279`) |
| Versiones de una hoja de cálculo | 2 | Recuperar una versión anterior |
| Cubo de análisis, `bi/sales` y `reports/generate` | 5 | Nada: ya hay reportes que hacen lo mismo |

`reports/generate` además acepta `outputFormat` (`reports/dto/generate-report.dto.ts:62`) y siempre responde JSON.

**Solución de raíz.** Una por una, en el Bloque 9: se le hace su pantalla o se retira.

**Qué impide que vuelva.** `rutas-sin-pantalla.mjs` usa los lectores de `verify:wire-contracts`; pasa a verificador con esta lista como tope, que solo puede bajar.

---

<a id="sd-15"></a>
## SD-15 · Configuración sin vigencia ni versión

**Media · P-6 · nuevo como conjunto.** Los procesos guardan versión, fecha y autor de cada publicación, y los presupuestos y las listas de materiales también tienen versión. Los
impuestos, los parámetros legales de nómina y los rangos fiscales tienen vigencia. Eso es lo correcto, y no lo cumplen:

- los datos y ajustes de la empresa (`organizations`, `organization_settings`): no se puede decir «desde el 1 de enero nos llamamos así»;
- las políticas de aprobación, los roles y las listas de precios: un cambio vale desde el instante en que se guarda, sin poder prepararlo ni volver atrás;
- los medios de pago, los conceptos de nómina y las sucursales.

**Solución de raíz.** No todo necesita versiones. Tres niveles: **vigencia** para lo que tiene fecha de entrada (precios, datos legales, conceptos), **borrador y publicación** para lo que
decide documentos y aprobaciones (diseños, políticas) y **rastro** para el resto ([SD-04](#sd-04)).

---

<a id="sd-20"></a>
## SD-20 · Lo mismo en Contabilidad

**Media · P-1 · solo para la sesión de Contabilidad: aquí no se toca.**

- `AccountSegmentDefinition.isRequired`: un segmento «obligatorio» que nadie exige.
- `DimensionRule.conditions` y las condiciones de `LedgerMappingRule`: se guardan y nadie las evalúa.
- `JournalEntry.affectsOpeningBalance`, `AccountHierarchyVersion`, `Account.customFields`, `OrganizationSubsidiary.acquisitionCost`.
- `statementMapping.balanceSheetCategory` e `incomeStatementCategory` (`chart-of-accounts/dto/create-account.dto.ts:29-30`).
- El IBAN y el SWIFT de la cuenta bancaria propia solo se enseñan.
- La categoría de un activo pide las cuentas de ganancia y de pérdida por baja, y la baja no las propone: las vuelve a pedir en blanco
  (`features/accounting/fixed-assets/fixed-asset-dispose.page.ts:60`).
- Los permisos `journal_entries:reverse` y `audit:approve_adjustment` ([SD-03](#sd-03)), y 24 rutas sin pantalla.

---

<a id="sd-16"></a>
## SD-16 · Ayuda, comentarios y dos atajos que anuncian algo que no existe

**Baja · P-7 · nuevo.** `layout/main/main.layout.ts:384`: seis entradas del menú y dos atajos de teclado (`:445` y `:448`, «Ayuda» e «Informar de un problema») llaman a
`comingSoon()`, que contesta «próximamente». La ventana de atajos los anuncia como si funcionaran.

![El menú de ayuda y su respuesta](capturas/sd-07-ayuda.png)

**Solución de raíz.** Ayuda abre la documentación; «Informar de un problema» crea un caso con el contexto (empresa, pantalla, versión y la referencia del último error). Hasta
entonces, no se ofrecen.

---

<a id="sd-17"></a>
## SD-17 · Datos que se piden o se guardan sin lector

**Baja · P-1.** Con destino FU-19 (tablas y columnas) o FU-21 (persona):

- **Se le piden a la persona:** el tamaño de la empresa al registrarse; el canal de un contacto de cobro; el puesto y el departamento
  de un usuario; la fecha límite de una solicitud de cotización, que se enseña y no limita (`procurement/rfqs.service.ts:137`).
- **Los escribe el sistema:** `Organization.taxIdVerifiedAt` (tres escrituras, ninguna lectura) y `User.isEmailVerified`. Un administrador cambia el correo de una persona, el sistema lo
  marca «sin verificar» (`users/users.service.ts:1028`) y nadie le pide verificarlo.
- **Se aceptan en silencio:** las etiquetas, los formatos condicionales y los nombres de rango de las hojas de cálculo; la capacidad y el costo por hora de un centro de trabajo; el
  tope y el nivel de aislamiento de una celda.
- **Se quedaron de antes:** `FiscalRegion`, `TaxScheme`, `CoaTemplate`, `TaxTemplate`, `TaxGroup`, `ReportDefinition`, `EInvoiceProviderConfig`, `TimeDimension`, `customers.industry` y
  `customers.defaultSalesAccountId`.

---

<a id="sd-18"></a>
## SD-18 · Nombres que deciden

**Baja · P-3 · nuevo.** `auth/policies/is-organization-owner.policy.ts:79` reconoce al dueño por el **nombre** del rol, y protege `DELETE /users/:id`. Hoy el nombre del rol de fábrica no se puede cambiar, así que
funciona de casualidad. `roles/roles.service.ts:234` y la pantalla de productos escriben «(Copia)» en español, sea cual sea el idioma.

**Solución de raíz.** El rol de fábrica lleva su clave (`system_role`), como ya hacen las cuentas y los diarios contables.

---

<a id="sd-19"></a>
## SD-19 · Piezas del cliente que nadie usa

**Baja · P-1.** De 404 componentes y directivas con 596 entradas y salidas: ninguna entrada sin enlazar, ningún botón sin acción en una pantalla real, 4 salidas sin oyente, 5 métodos de
pantalla sin uso y 22 de acceso a datos ([lista](evidencias/piezas-del-cliente.txt)). Es poco. Se retiran con FU-53.
