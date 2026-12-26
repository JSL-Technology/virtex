# Prompt de traspaso: remediación de la auditoría de facturación RD (rama `claude/upbeat-cerf-2wh76w`)

Vas a continuar el trabajo de otra IA en el monorepo **Virtex**. Lee este documento entero antes de tocar nada.

## 1. Encargo y reglas del usuario (obligatorias)

**Encargo.** Corregir todos los hallazgos de las dos auditorías sin omitir ninguno:

- Auditoría F-01..F-10: `docs/auditorias/2026-12-13-auditoria-preparacion-facturacion-RD-estandares/`.
- Auditoría A-01..A-08, R-07 y el aviso 607/608: `docs/auditorias/2026-12-13-auditoria-preparacion-facturacion-RD/INFORME.md`.

**Prohibidos los parches.** Todo problema se corrige de raíz, sin importar el costo, con soluciones robustas, escalables y seguras según las mejores prácticas. Nada de "mientras tanto".

**Revisar también lo ya implementado.** La regla aplica al código que ya existía. Hay que buscar soluciones provisionales ("for now", "simplified", `?? 'USD'`, `.catch(() => null)`, `as any`, etc.) y rehacerlas bien.

**Excluido.** No toques `apps/backend/api/src/app/shared/tenancy/tenant-repository.patch.ts` ni el rediseño del DataSource/EntityManager por tenant: el usuario lo resuelve en otra rama.

**Idioma.** Al usuario se le reporta en español. En los textos en español de la interfaz se usa "tú".

**Git:**
- Trabaja y haz push solo en `claude/upbeat-cerf-2wh76w`.
- No abras PR salvo que el usuario lo pida.
- No pongas identificadores de modelo en commits ni en código.
- Trata los datos del usuario como privados.

## 2. Entorno y herramientas

**Stack.** NestJS 11 + Fastify + TypeORM + PostgreSQL 16 con RLS por tenant, Angular 20 con signals, Nx y jest.

**Base de datos:**
- Si Postgres o Redis están caídos: `service postgresql start` y `redis-server --daemonize yes`.
- Migraciones: `npm run migration:run`.
- Deriva de esquema: `npm run check:schema-drift`. Debe decir "✓ No schema drift".

**Pruebas:**
- API: `npx jest -c apps/backend/api/jest.config.cts [ruta]`.
- Cliente: `npx jest -c apps/core/client-web/jest.config.cts [ruta]`.
- No hagas `git stash` mientras corre jest: contamina la ejecución.

**Tipos:** `npx tsc --noEmit -p` con cada uno de:
- `apps/backend/api/tsconfig.app.json`
- `apps/backend/api/tsconfig.spec.json`
- `apps/core/client-web/tsconfig.app.json`

**Verificadores (deben quedar en su línea base):**

| Comando | Qué exige |
|---|---|
| `npm run verify:country-neutrality` | Nada de wording DGII/RD fuera de `markets/do`. Las claves i18n propias de un mercado van en `returns.do.*` o `einvoicing.do.*`. |
| `npm run verify:boundaries` | |
| `npm run verify:tenant-scope` | Un query builder sin alcance por tenant lleva el comentario `tenant-scope-guard-allow: <razón>`. |
| `npm run verify:cron-exclusive` | Cada `@Cron` lleva `@ExclusiveJob()`. |
| `npm run verify:message-params` | Cada `{{param}}` de un mensaje se pasa como parámetro. |
| `npm run verify:localized-errors` | |
| `npm run verify:migration-identities` | |
| `npm run verify:body-dto` | |
| `npm run verify:form-a11y` | |

**i18n:**
- El origen está en `libs/shared/locales/src/base/*.json`, con formato `{ "clave": { "es", "en", "pt" } }`.
- Después de cambiarlo: `npm run i18n:build` y `npm run i18n:verify`.
- Los JSON generados se commitean.

**FK entre tablas de tenant.** Una migración que añade una FK entre dos tablas de tenant debe ejecutar `SELECT virtex_install_same_tenant_guards()`.

**Avisos al cliente.** Se emiten con `addNotice({code, messageKey, messageParams})` (`i18n/request-notices.ts`) y viajan en la cabecera `Virtex-Notices`.

## 3. Hecho y publicado (commits en la rama)

- **06338060:** F-01 ambiente TesteCF por empresa; F-02 suspensión por credenciales rechazadas; F-03 backoff y presupuesto de consultas; sello reutilizado; A-03 reconciliador en paralelo.
- **009e2128:** A-01/A-02. La representación impresa de una nota cita el documento que modifica y el total muestra el ISC.
- **0c8f8dd1:** QR versión 8 de la DGII cuando cabe. Las pruebas ya no salen a la red.
- **5a85977b:** F-06. TipoIngresos congelado por documento al emitir, perfil fiscal editable y raíz de atajos previos (inyección de dependencias, error tipado, `sealed_at`).
- **f258c764:** la moneda base deja de tener valor por defecto.
  - Se eliminaron unos 30 `?? 'USD'`/`'DOP'`.
  - Contrato `organizationBaseCurrency` (lanza error) y `findOrganizationBaseCurrency` (nullable).
  - CHECK `^[A-Z]{3}$` en la base de datos; el cliente acepta `currency: string | null`.
  - FK `workflow_instances.definition_id`.
  - Borrados de almacenamiento duraderos: `StorageReclaimerService` + tabla `storage_pending_deletions` + barrido por cron. Las estrategias local y S3 ya lanzan error al fallar.
  - Ya no se tragan errores en el reintento RFCE, el ajuste por inflación, cobranzas e invitaciones.
- **8618c135:** F-08. El 607 y el 608 no se exigen al emisor 100 % e-CF.
  - `ReturnDispensation` en `markets/contracts/returns.ts` y `markets/do/returns/electronic-issuer-dispensation.ts`.
  - Columna `fiscal_report_filings.dispensation` y estado "No requerida" en el cliente.
  - El 606 sigue exigible, porque las fuentes oficiales se contradicen.

## 4. En curso, SIN pruebas: F-07, entrega gratuita (TipoPago 3)

Está en el commit WIP más reciente de la rama. Compila (tsc de la API, de los specs y del cliente), la migración está ejecutada, la deriva está limpia e i18n:verify pasa. Ni la suite completa ni los verificadores se han corrido después de estos cambios.

**Base legal:**
- Ley 11-92, art. 336.2: la transferencia a título gratuito está gravada con ITBIS.
- Ley 11-92, art. 50.k: hay que emitir comprobante.
- Ley 11-92, art. 340.a: la base de la transferencia no puede ser inferior al costo.
- Formato e-CF v1.0: TipoPago 3 = Gratuito, "no válidas para crédito fiscal".

**Qué está hecho:**
- **Mercado:**
  - `MarketGratuitousTransfer {documentTypes, taxable, valueFloor: 'COST'|null, legalBasis}` en `markets/contracts/documents.ts`, accesible con `gratuitousTransferOf()` (`markets/queries/documents.ts`).
  - Valor para RD (`markets/do/documents.ts`): `['E32','B02']`, `valueFloor 'COST'`.
- **Factura:**
  - Columna `invoices.consideration` (`'ONEROUS'|'GRATUITOUS'`) con CHECK `CHK_invoices_consideration`.
  - CHECK `CHK_invoices_gratuitous_owes_nothing`: si es gratuita, net_receivable, balance, service_charge y las retenciones valen 0.
  - Migración `1790130700000-GratuitousTransfers.ts`. También crea la cuenta 5350 `GIVEAWAY_EXPENSE` para los tenants existentes y la columna `organization_settings.default_giveaway_expense_account_id`.
- **Rol contable:**
  - `AccountRole.GIVEAWAY_EXPENSE`.
  - Hoja 5350 en `localization/fiscal/coa-builder.ts`.
  - Asignación en el provisioner y en `settings-sections.ts`.
  - `org-settings.service` y el campo en `settings-declarations.ts` del cliente.
- **Reglas** (`invoices/gratuitous-transfer.ts`):
  - `gratuitousTermsFor`, `assertGratuitousRequest`: rechaza retención, cargo por servicio, descuentos y forma de pago, cada uno con su clave.
  - `assertGratuitousDocumentType`, `assertGratuitousValueFloor`, `NO_WITHHOLDING`.
- **`invoices.service.ts`:**
  - `buildDocument` y `preview` validan, se saltan el resolver de retenciones y fijan `netReceivable` 0, `paymentMethod` OTHER y `consideration`.
  - `updateDraft` copia `consideration`.
  - `assignFiscalNumber` elige el tipo permitido (`gratuitousTypeToIssue`) y valida el asignado.
  - `issueWithin` deja el estado PAID para la gratuita y comprueba el valor mínimo contra el costo realmente aliviado del stock.
  - La nota de crédito hereda `consideration` con `netReceivable` 0. La nota de débito se rechaza (`invoices.gratuitous.no_debit_note`).
  - `invoicingContext` expone `gratuitousTransfer {documentTypes, accountConfigured}`.
- **Asiento** (`invoice-posting.service.ts`):
  - Gratuita: Dr obsequios (ITBIS+ISC) / Cr ITBIS por pagar / Cr ISC por pagar (`postGratuitousTax`). El costo va a la cuenta de obsequios en lugar del costo de ventas.
  - Se extrajo `record()`.
  - Cambio de semántica en `resolveAccount`: ahora gana la cuenta configurada en ajustes antes que la cuenta del rol (antes era al revés, y eso era un bug). **Revisa que ninguna prueba dependa del orden anterior.**
- **e-CF:**
  - `dgii.adapter.ts` envía `tipoPago '3'`, sin formas de pago y sin fecha límite.
  - `ecf-validator.service.ts` rechaza TipoPago 3 en un E31 y TipoPago 3 con formas de pago.
- **607:** `return-dataset.ts` asigna la gratuita a `settlement.other`.
- **Reportes:** se excluye `consideration <> 'ONEROUS'` en `dashboard-charts.service.ts` (tendencia, por estado, por producto, ventas de hoy/ayer), `profitability.service.ts` y `datasheet-variables.service.ts`.
- **PDF:** leyenda `invoice.pdf.gratuitous_legend` en `invoice-document.hbs` (`gratuitous` en el contexto del renderer).
- **Cliente:**
  - Casilla "Entrega gratuita" en `features/invoices/new`. Solo aparece si `context.gratuitousTransfer`. Oculta forma de pago, descuentos y retenciones, filtra los tipos de comprobante y limpia los valores.
  - Insignia en el detalle; `canDebit` es falso para una gratuita.
  - Tipos `InvoiceConsideration`.
- **i18n:** claves `invoices.gratuitous.*`, `invoices.new.gratuitous*`, `invoices.detail.gratuitous`, `ledger.sales.goods_given_away`, `einvoicing.do.gratuitous_*`, `settings.sections.fields.giveaway_expense_account*`. Se corrigió `einvoicing.do.payment_type_must_cash_credit`, que ahora incluye el 3.

**Falta para cerrar F-07:**
1. **Pruebas:**
   - Unitarias de `gratuitous-transfer.ts`.
   - `invoice-posting`: asiento gratuito, costo a obsequios y anulación espejo.
   - `invoices.service`: emisión gratuita con estado PAID, rechazo del E31, elección automática de E32/B02, valor menor al costo y nota de débito rechazada.
   - `dgii.adapter`/`ecf-xml-builder`: TipoPago 3 sin TablaFormasPago.
   - Validador.
   - 607 con `other`.
   - Cliente: payload gratuito y casilla oculta si el mercado no la ofrece.
   - Prueba de integración con la base de datos real del CHECK `CHK_invoices_gratuitous_owes_nothing`.
2. **Rutas que pueden estar rotas por el cambio de `resolveAccount`:** corre `invoices/**`, `einvoicing/**`, `compliance/**`, `pos/**` y `accounting/**`.
3. **Revisar otros lectores de facturas** que cuenten ventas o cuentas por cobrar y deban excluir las gratuitas:
   - copilot/IA (`invoices.copilot-tools.ts`, `ai/`), estados de cuenta de clientes, cobranzas, exportaciones (`invoices-data-transfer.provider.ts`), anomalías, `customer-payments` y el IT-1.
   - Asegúrate de que el IT-1 sí incluya el ITBIS de las gratuitas: está gravado.
4. **Invoice → quote:** confirmar que la conversión de cotización y el POS siguen siendo ONEROUS.
5. **Columnas con valor por defecto 'USD':** `invoice.entity.ts` tiene `currency_code` con default `'USD'` (y quizá otras entidades). Elimínalo con una migración, igual que se hizo en f258c764.

## 5. Pendientes después de F-07 (en orden)

1. **F-04 / A-07:** entrega al comprador del e-CF después del Track ID (envío del XML al receptor o flujo receptor), o documentar la decisión con base oficial.
2. **A-04:** documentar que falta el Directorio CerteCF y mostrar un mensaje en la UI.
3. **A-06:** keyring versionado para `SIGNING_CERT_ENCRYPTION_KEY` (id de clave por registro, rotación con re-cifrado y opción de KMS).
4. **R-07:** catálogo ISC solo desde fuente oficial (DGII).
5. **#11, auditoría de soluciones provisionales:**
   - Dígitos verificadores oficiales de UY, GT, EC y HN, solo de fuentes oficiales.
   - Validador e164 de teléfonos ("For now").
   - Cliente: `accounts-payable.ts` ("simplified for now") y `websocket.service.ts:65`.
   - `updateDraft` existe pero ninguna pantalla edita borradores: añadir la edición.
   - `as any` en `main.ts:272`, `auth.controller.ts:109`, `chart-of-accounts.service.ts:718/728`, los charts del cliente, `datasheet-grid`, `tab-wrapper` y `login.page.ts:276`.
   - Migrar las plantillas duplicadas de campos fiscales del formulario de cuentas por pagar y del de producto a `vx-fiscal-fields`.
   - `.catch(() => null)` del embedding en `product-vision` y `catch` del `readdir` en `help.service`.
6. **F-09:** probar `tools/ci/apply-branch-ruleset.sh` e informar del resultado.
7. **Informes:** añadir una sección de "Remediación" en los dos informes de auditoría, con cada hallazgo, su commit y cómo se verificó.
8. **Verificación final completa:**
   - jest completo de la API y del cliente.
   - Todos los `verify:*`, la deriva de esquema, i18n, tsc y lint de los archivos tocados. En los specs de reconciliation y profitability hay errores de restricted-import previos, en las líneas 4–5.
   - Commit y push. Sin PR.

## 6. Última verificación conocida

- Antes de F-08: jest completo de la API con 453 suites y 5781 pruebas OK.
- Después de F-08: markets+compliance (871 pruebas), fiscal-returns del cliente (16), los verificadores y la deriva, todo OK.
- No se ha vuelto a correr el jest completo del cliente después de los arreglos de moneda base.
