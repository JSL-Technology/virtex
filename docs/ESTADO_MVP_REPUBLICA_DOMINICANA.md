# Estado del producto para República Dominicana

Qué hace hoy el producto para una empresa dominicana, con qué código y con qué prueba, y qué falta.

> **Conclusión: no está listo para facturar en producción.** El software cubre el ciclo del e-CF,
> pero ningún comprobante suyo ha sido aceptado por la DGII: falta el certificado digital de un
> contribuyente y la certificación como emisor. Los demás impedimentos están en §5.

## Cómo se mantiene este documento

- Las tablas de §1, §2 y §3 las escribe el código, a partir de lo que declara el paquete de país
  (`apps/backend/api/src/app/markets/do/index.ts`). No se editan a mano:
  `npm run docs:product-status -- --write`.
- En §4, una capacidad «Hecho» o «Parcial» cita el código que la hace y la prueba que la demuestra.
- CI falla si las tablas no coinciden con el código, si una capacidad no tiene respaldo o si un
  documento vivo cita una ruta que no existe (`verify:architecture-docs`).

La versión anterior, del 11-09-2026, afirmaba capacidades que el código no tenía y citaba archivos
inexistentes (auditoría del 18-12-2026, hallazgo R-07).

## 1. Cobertura que declara el mercado

Es la misma declaración que ve una empresa al registrarse.

<!-- cobertura:inicio -->
| Área | Estado | Alcance declarado |
|---|---|---|
| Contabilidad y ERP | Hecho | Contabilidad, inventario, compras, tesorería y reportes financieros |
| Impuestos | Hecho | ITBIS 18 % / 16 % / exento |
| Facturación electrónica | Hecho; pide credenciales | DGII e-CF. Requiere tu certificado digital de la DGII. |
| Declaraciones | Hecho | Formatos 606, 607, 608 y 609; formato 623 (retenciones del Estado, anual por cierre fiscal); borradores del IT-1 y su Anexo A (casilla por casilla), del IR-17 (casillas 1 a 25 de la Versión 2026, confirmadas con la Guía técnica DGII de retenciones del Estado), del IR-3 (conciliación con el SUIR), del anticipo del ISR (art. 314, antes y después de la Ley 30-26), del IR-1 (borrador anual de personas físicas), de la declaración anual del Régimen Simplificado (RST, formularios RS1 a RS4 de abril de 2026; a quien está en él no se le pide lo que esa declaración sustituye) y del IR-2 (borrador anual de sociedades con la tasa del ejercicio, 27 % o 30 % transitorio, los anticipos y el crédito por ISR liquidado) |
| Declaraciones | Falta | en el IR-2, los ajustes fiscales de la renta neta gravable (los determina la empresa: el borrador parte del resultado contable); en el IR-17, las retribuciones complementarias (casilla 28, anexos IR-9) y los convenios de doble tributación (casilla 26); recargos e intereses (Ley 30-26); en el IT-1, las casillas de constructoras y comisionistas (las importaciones, las retenciones por tarjeta y lo percibido por la DGA se escriben al prepararlo, porque solo constan en la DGA y en la Oficina Virtual); los anexos de la RST y sus límites de los ejercicios anteriores a 2026 |
| Retenciones | Hecho | ITBIS e ISR retenidos a personas físicas (ISR desde 01-07-2026, Ley 30-26: 15 % en honorarios y en alquileres, 3 % en servicios técnicos); ITBIS 100 % en compras a acogidos al RST (Decreto 265-19); pagos del Estado: ITBIS 30 % (100 % en servicios de personas físicas), ISR 5 % a proveedores registrados (personas físicas y jurídicas) dispensado cuando la operación se ampara en un e-CF de cualquier tipo (Ley 32-23 art. 34, Decreto 587-24 art. 44, Consultas DGII 14-2024 y 23-2025), ISR 10 %/15 % a personas físicas no registradas; ITBIS entre sociedades por tipo de servicio (NG 02-05, 07-09, 13-07) con la excepción del e-CF (NG 02-2026), en compras; ISR a pagos al exterior por concepto: 27 %, 15 % regalías y servicios digitales desde 01-07-2026, 30 % sobre RD$1,000 millones (Ley 30-26), fletes, dividendos e intereses |
| Nómina | Hecho | SDSS (AFP, SFS, SRL), INFOTEP e ISR asalariados |
| Notas de débito | Hecho | — |
| Anulación | Hecho | Un comprobante en papel se anula y va en el formato 608; un e-CF recibido por la DGII se revierte con una nota de crédito (E34); los números sin usar se anulan ante la DGII (ANECF) |
<!-- cobertura:fin -->

## 2. Comprobantes

<!-- comprobantes:inicio -->
| Tipo | Comprobante | Soporte | Corresponde a |
|---|---|---|---|
| B01 | Factura de Crédito Fiscal | Papel | Ventas |
| B02 | Factura de Consumo | Papel | Ventas |
| B03 | Nota de Débito | Papel | Ventas y compras |
| B04 | Nota de Crédito | Papel | Ventas |
| B11 | Comprobante de Compras | Papel | Compras: lo emite la empresa que compra |
| B13 | Comprobante para Gastos Menores | Papel | Compras: lo emite la empresa que compra |
| B14 | Comprobante para Regímenes Especiales | Papel | Ventas |
| B15 | Comprobante Gubernamental | Papel | Ventas |
| B16 | Comprobante para Exportaciones | Papel | Ventas |
| B17 | Comprobante para Pagos al Exterior | Papel | Compras: lo emite la empresa que compra |
| E31 | Factura de Crédito Fiscal Electrónica | Electrónico | Ventas |
| E32 | Factura de Consumo Electrónica | Electrónico | Ventas |
| E33 | Nota de Débito Electrónica | Electrónico | Ventas y compras |
| E34 | Nota de Crédito Electrónica | Electrónico | Ventas |
| E41 | Comprobante Electrónico de Compras | Electrónico | Compras: lo emite la empresa que compra |
| E43 | Comprobante Electrónico para Gastos Menores | Electrónico | Compras: lo emite la empresa que compra |
| E44 | Comprobante Electrónico para Regímenes Especiales | Electrónico | Ventas |
| E45 | Comprobante Electrónico Gubernamental | Electrónico | Ventas |
| E46 | Comprobante Electrónico para Exportaciones | Electrónico | Ventas |
| E47 | Comprobante Electrónico para Pagos al Exterior | Electrónico | Compras: lo emite la empresa que compra |
<!-- comprobantes:fin -->

Los de papel sirven a la empresa que todavía no emite electrónicamente, y a la que declara una
contingencia.

## 3. Declaraciones y formatos

Los formatos de envío (606, 607, 608, 609 y 623) siguen las macros oficiales de la DGII. Los demás
son borradores: traen las cifras casilla por casilla para completarlos en la Oficina Virtual.
**Ninguno ha pasado por el prevalidador oficial** (§5).

<!-- declaraciones:inicio -->
| Código | Qué es | Periodicidad | Archivo |
|---|---|---|---|
| 606 | Compras | Mensual | TXT |
| 607 | Ventas | Mensual | TXT |
| 607-FC | Resumen de facturas de consumo | Mensual | TXT |
| 608 | Anulados | Mensual | TXT |
| 609 | Pagos al exterior | Mensual | TXT |
| IT-1 | Borrador de la declaración del ITBIS y Anexo A | Mensual | TXT |
| IR-17 | Otras retenciones (borrador) | Mensual | TXT |
| IR-3 | Retenciones de asalariados (conciliación) | Mensual | TXT |
| ANTICIPO-ISR | Anticipo del ISR (borrador) | Mensual | TXT |
| IR-2 | Declaración anual de sociedades (borrador) | Anual | TXT |
| IR-1 | Declaración anual de personas físicas (borrador) | Anual | TXT |
| RST | Declaración anual del régimen simplificado (borrador) | Anual | TXT |
| 623 | Retenciones del Estado | Anual | TXT |
| novedades | Novedades TSS | Mensual | TXT |
| suir | Autodeterminación TSS | Mensual | TXT |
<!-- declaraciones:fin -->

## 4. Capacidades

<!-- capacidades:inicio -->

### 4.1 Facturación electrónica

| Capacidad | Estado | Código | Prueba | Límite conocido |
|---|---|---|---|---|
| XML de los diez tipos de e-CF, válido contra los XSD oficiales | Hecho | `libs/shared/ecf/src/lib/ecf-builder.ts`, `regimes/do/ecf-xml-builder.service.ts` | `regimes/do/ecf-xsd-conformance.spec.ts`, `regimes/do/invoice-ecf-amounts.property.spec.ts` | — |
| Revisión del documento antes de gastar un número | Hecho | `einvoicing/services/fiscal-submission.service.ts` | `einvoicing/services/fiscal-preflight.integration.spec.ts` | — |
| Firma XMLDSig y custodia cifrada del certificado, con rotación de clave | Hecho | `regimes/do/ecf-signer.service.ts`, `einvoicing/services/certificate-vault.service.ts` | `regimes/do/ecf-signer.service.spec.ts`, `einvoicing/services/certificate-vault.spec.ts`, `einvoicing/services/signing-key-rotation.integration.spec.ts` | Probado con certificados de prueba |
| Envío, seguimiento, resumen de consumo (RFCE), reintentos e idempotencia | Hecho | `regimes/do/dgii.adapter.ts`, `regimes/do/dgii-transport.service.ts`, `einvoicing/services/fiscal-submission.reconciler.ts` | `regimes/do/dgii.adapter.spec.ts`, `einvoicing/services/fiscal-submission.recovery.spec.ts`, `einvoicing/services/fiscal-submission.reconciler.spec.ts` | Contra la DGII solo se ha llegado a la autenticación de TesteCF |
| E41, E43 y E47 emitidos desde Compras | Hecho | `accounts-payable/self-issued-bills.service.ts`, `einvoicing/services/self-issued-purchase-documents.service.ts` | `accounts-payable/self-issued-bill.rules.spec.ts`, `einvoicing/services/fiscal-preflight.integration.spec.ts` | Un E41 aceptado se corrige con un E34 emitido por el comprador, que el producto no emite todavía |
| Corrección de un comprobante rechazado | Hecho | `einvoicing/services/fiscal-rejection.service.ts`, `invoices/services/invoice-rejection.service.ts` | `einvoicing/services/fiscal-reissue.integration.spec.ts`, `invoices/services/invoice-rejection.service.spec.ts` | — |
| Entrega al comprador electrónico y su acuse | Hecho | `regimes/do/dgii-counterparty-delivery.service.ts`, `regimes/do/dgii-counterparty-client.ts` | `regimes/do/dgii-counterparty-delivery.integration.spec.ts` | En CerteCF no hay directorio de receptores |
| Recepción de e-CF de proveedores, acuse y aprobación comercial | Hecho | `regimes/do/dgii-receptor.service.ts`, `einvoicing/services/received-document-answers.service.ts` | `regimes/do/dgii-receptor.integration.spec.ts`, `regimes/do/dgii-receptor.http.spec.ts`, `regimes/do/dgii-event-xml.spec.ts` | — |
| Anulación de secuencias sin usar (ANECF) | Hecho | `regimes/do/dgii-range-void.service.ts` | `regimes/do/dgii-range-void.integration.spec.ts` | La DGII no publica si acepta números de un rango vencido |
| Contingencia declarada, con comprobantes en papel y su reemplazo posterior | Hecho | `einvoicing/services/fiscal-contingency.service.ts`, `einvoicing/services/contingency-replacements.service.ts` | `einvoicing/services/fiscal-contingency.integration.spec.ts`, `app/contingency-cycle.integration.spec.ts` | — |
| La caja firma y emite sin conexión, y envía en 72 horas | Hecho | `apps/pos/src/app/core/offline-signer.service.ts`, `pos/pos-offline-documents.service.ts` | `apps/pos/src/app/core/offline-signer.service.spec.ts`, `pos/pos-offline-numbers.integration.spec.ts`, `libs/shared/offline-signing/src/lib/signing-kit.spec.ts` | Requiere autorizar cada caja; ver los riesgos en `docs/pos.md` |
| Representación impresa con QR y código de seguridad | Hecho | `invoices/services/invoice-renderer.service.ts`, `libs/shared/fiscal-qr/src/lib/fiscal-qr.ts` | `invoices/services/invoice-renderer.service.spec.ts`, `einvoicing/services/fiscal-submission.printed-stamp.spec.ts`, `libs/shared/fiscal-qr/src/lib/fiscal-qr.spec.ts` | — |
| Mensajes de la DGII explicados en el idioma de la interfaz | Hecho | `markets/do/einvoicing/authority-messages.ts` | `markets/do/einvoicing/authority-messages.spec.ts` | Un mensaje que no está en el catálogo se muestra como llegó |
| Conservación de 10 años y archivo fiscal descargable | Hecho | `einvoicing/services/fiscal-archive.service.ts` | `einvoicing/services/fiscal-archive.integration.spec.ts`, `database/fiscal-record-retention.integration.spec.ts` | El archivo no incluye comprobantes en papel |

### 4.2 Declaraciones

| Capacidad | Estado | Código | Prueba | Límite conocido |
|---|---|---|---|---|
| 606, 607, 608 y 609 | Hecho | `markets/do/returns/purchases-606.ts`, `markets/do/returns/sales-607.ts`, `markets/do/returns/annulled-608.ts`, `markets/do/returns/foreign-609.ts` | `markets/do/returns/returns.spec.ts`, `compliance/dgii-reports.integration.spec.ts` | Sin prevalidar |
| 623, retenciones del Estado | Hecho | `markets/do/returns/state-withholdings-623.ts` | `markets/do/returns/state-withholdings-623.spec.ts` | Sin prevalidar |
| IT-1 y Anexo A | Parcial | `markets/do/returns/itbis-it1.ts` | `markets/do/returns/itbis-it1.spec.ts` | Sin casillas de constructoras ni comisionistas; lo que solo consta en la DGA o en la Oficina Virtual se escribe al prepararlo |
| IR-17 | Parcial | `markets/do/returns/withholdings-ir17.ts` | `markets/do/returns/withholdings-ir17.spec.ts` | Sin retribuciones complementarias ni convenios de doble tributación |
| IR-3 e IR-1 | Hecho | `markets/do/returns/payroll-ir3.ts`, `markets/do/returns/income-tax-ir1.ts` | `markets/do/returns/payroll-ir3.spec.ts`, `markets/do/returns/income-tax-ir1.spec.ts` | Borradores |
| IR-2 | Parcial | `markets/do/returns/income-tax-ir2.ts` | `markets/do/returns/income-tax-ir2.spec.ts` | Parte del resultado contable: los ajustes fiscales los determina la empresa |
| Anticipos del ISR | Hecho | `markets/do/returns/income-tax-advances.ts` | `markets/do/returns/income-tax-advances.spec.ts` | — |
| Régimen Simplificado (RS1 a RS4) | Parcial | `markets/do/returns/simplified-regime-return.ts` | `markets/do/returns/simplified-regime-return.spec.ts` | Sin anexos ni límites de ejercicios anteriores a 2026 |
| Percepción de ITBIS a importadores informales (art. 354-1) | Falta | — | — | Pendiente del reglamento |

### 4.3 Ventas, caja, contabilidad y nómina

| Capacidad | Estado | Código | Prueba | Límite conocido |
|---|---|---|---|---|
| ITBIS por línea, tasa vigente en la fecha e impuesto selectivo | Hecho | `invoices/sales-tax.engine.ts`, `markets/do/taxes.ts` | `invoices/sales-tax.engine.spec.ts`, `invoices/tax-rate-on-date.spec.ts`, `markets/do/taxes/excise.spec.ts` | — |
| Retenciones de ITBIS e ISR | Hecho | `invoices/services/withholding-resolver.service.ts` | `invoices/withholding-resolver.spec.ts`, `invoices/withholding-market.spec.ts` | — |
| Venta en caja, devoluciones y contabilización | Hecho | `pos/pos.service.ts`, `pos/pos-posting.service.ts` | `pos/pos.service.spec.ts`, `pos/pos-posting.service.spec.ts`, `pos/pos-returns.service.spec.ts` | — |
| Asientos de partida doble y cierre de períodos | Hecho | `journal-entries/journal-entries.service.ts` | `accounting/ledger-invariants.spec.ts`, `accounting/period-close.spec.ts` | — |
| Estado de flujos de efectivo | Hecho | `financial-reporting/financial-reporting.service.ts` | `financial-reporting/cash-flow-statement.spec.ts` | — |
| Balance general y estado de resultados | Hecho | `financial-reporting/financial-reporting.service.ts` | `financial-reporting/financial-statements.integration.spec.ts` | Con el resultado antes de impuesto y el ISR en su propia línea. Sin columna comparativa del período anterior |
| Nómina: AFP, SFS, SRL, INFOTEP e ISR | Hecho | `payroll/services/payroll-calculation.service.ts` | `payroll/services/payroll-calculation.service.spec.ts`, `markets/do/payroll/engine.spec.ts`, `payroll/services/dominican-statutory-data.spec.ts` | — |
| De quién es un RNC o una cédula y en qué estado está, según el listado de la DGII | Hecho | `taxpayer-registry/taxpayer-registry.service.ts`, `taxpayer-registry/registry-loading.service.ts`, `markets/do/identity/dgii-taxpayer-registry.ts` | `taxpayer-registry/taxpayer-registry.integration.spec.ts`, `tools/verify/taxpayer-registry.ts` | El archivo se sube a mano cada día. El nombre de las personas no se muestra hasta tener la opinión de un abogado |
| Aislamiento entre empresas en la base de datos | Hecho | `shared/tenancy/tenant-table-classification.ts` | `tools/verify/rls-isolation.ts`, `tools/verify/rls-runtime.ts` | — |
| Cobro con tarjeta en caja por Azul o CardNet | Falta | — | — | Stripe solo cobra la suscripción al producto |
| Conexión directa con bancos | Falta | — | — | Los extractos se importan por archivo; la conexión depende del contrato de cada empresa con su banco |
| API pública, claves de API y webhooks firmados para integradores | Hecho | `integrations/public-api/public-api-document.ts`, `integrations/api-keys/api-keys.service.ts`, `integrations/webhooks/webhook-dispatcher.service.ts`, `apps/core/client-web/src/app/features/settings/system/integrations/integrations.page.ts` | `tools/verify/public-api.ts`, `integrations/webhooks/webhooks.integration.spec.ts`, `integrations/integration-guide.spec.ts`, `apps/core/client-web/src/app/features/settings/system/integrations/webhooks-card.component.spec.ts` | Clientes, productos y facturas; sin OAuth para terceros, SDK ni entorno de pruebas para integradores |

<!-- capacidades:fin -->

## 5. Lo que el código no puede resolver

| Pendiente | Por qué impide salir a producción | Referencia |
|---|---|---|
| Certificado digital de un contribuyente y certificación como emisor ante la DGII | Sin ella no se puede emitir con efecto legal, y ninguna prueba local la sustituye | `docs/operacion/certificacion-emisor-ecf-RD.md`, `docs/operacion/protocolo-certificacion-ecf.md` |
| Pasar 606, 607, 608, 609 y 623 por el prevalidador oficial | Un formato mal escrito se rechaza en la Oficina Virtual | Requiere datos de un piloto |
| Proteger `main` en GitHub | Hoy se puede fusionar sin CI en verde | `docs/operacion/gobierno-de-main.md` |
| Prueba de penetración externa | El sistema guarda certificados de firma y datos fiscales | — |
| Cuentas de AWS: aplicar la infraestructura y medir en ellas una recuperación | Está escrita y probada con AWS simulado, no aplicada. El RPO y el RTO solo se han medido en CI, con una base pequeña | `deploy/terraform/README.md`, `docs/operacion/recuperacion-ante-desastres.md` |
| Visibilidad del repositorio y licencia | El código y las auditorías internas son públicos | — |
| Nivel de servicio y mesa de ayuda | Las empresas medianas y grandes lo exigen por contrato | — |

El detalle de cada hallazgo está en
`docs/auditorias/2026-12-18-auditoria-integral-fe-RD-c99e9b32/INFORME.md` y
`docs/auditorias/2026-12-19-qa-fe-RD-c99e9b32/INFORME.md`. Qué se hizo con cada uno, en
`docs/auditorias/2026-12-23-correcciones-fe-RD/INFORME.md`.
