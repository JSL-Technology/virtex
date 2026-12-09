# Inventario del proyecto

**Fecha:** 2026-12-09 · **Commit:** `df1edb40` (rama `ccr-57149fa1-zpxb45`, árbol limpio al comenzar) · **Historial:** 391 commits desde el 2026-09-14.

## 1. Cifras (medidas en esta sesión)

| Medida | Valor | Cómo se obtuvo |
| --- | --- | --- |
| Archivos versionados (sin `.git`) | 5 833 | `find . -type f -not -path './.git/*' \| wc -l` |
| Líneas TypeScript en `apps`, `libs` y `tools` | ~445 600 | `wc -l` |
| Archivos `*.spec.ts` | 677 | `find apps -name '*.spec.ts'` |
| Módulos de backend (`apps/backend/api/src/app/*`) | 80 entradas (≈77 módulos) | `ls` |
| Migraciones | 235 (todas aplicadas en TEST-002) | `ls …/migrations` |
| Áreas del cliente web (`features/`) | 34 | `ls` |
| Módulo `einvoicing` | ~15 600 líneas, 8 regímenes (DO, MX, CO, PE, EC, CL, BR, AR) | `wc -l` |

## 2. Stack

| Capa | Tecnología | Versión |
| --- | --- | --- |
| Monorepo | Nx | 22.7.12 |
| Backend | NestJS | ^11 |
| ORM y base de datos | TypeORM ^0.3.31 sobre PostgreSQL 16 (+pgvector) | |
| Colas | BullMQ ^5.58 sobre Redis 7 | |
| Frontend | Angular | ~20.3 |
| POS | Angular, aplicación aparte (`apps/pos`) | |
| Escritorio | Electron | 45.2.3 |
| Motor de IA | Python (`apps/ai-engine`) con Dockerfile; API de Anthropic | |
| XML / firma | `xmlbuilder` ^15.1.1, `xml-crypto` ^6.1.2, `@xmldom/xmldom`, `node-forge` 1.4.4 | |
| HTTP hacia la DGII | `axios` ^1.20 + `form-data` | |
| PDF y QR | Chromium (renderizado HTML a PDF), `qrcode` | |
| Node | 22 (`.nvmrc`) | probado con 22.23.5 |
| CI | GitHub Actions: `ci.yml`, `codeql.yml`, `ai-eval.yml`, `desktop-release.yml` | |

**Dependencias:** el repositorio tiene su propia puerta de avisos de seguridad (`verify:dependency-advisories`, que en CI juzga cada copia instalada). En esta sesión no se ejecutó porque necesita red hacia el registro de avisos (SEC-004).

## 3. Módulos del backend

accounting, accounts-payable, ai, analytical-reporting, audit, auth, bi, budgets, cache,
chart-of-accounts, collections, common, compliance, config, consolidation, contracts,
control-plane, core, currencies, customer-service, customers, dashboard, data-transfer, database,
datasheets, dimensions, documents, **einvoicing**, extensions, financial-reporting, fixed-assets,
geo, hcm, health, i18n, inbound-mail, intercompany, inventory, **invoices**, journal-entries, legal,
localization, mail, manufacturing, **markets**, metrics, my-work, notifications, organizations,
overview, payment, payroll, pos, price-lists, procurement, projects, push-notifications, queues,
reconciliation, relationship-map, reports, roles, saas, sales, search, security, shared, storage,
suppliers, supply-chain, taxes, treasury, units-of-measure, users, websockets, workflow-engine,
workflows.

### Estado frente a los 25 módulos funcionales del encargo (§6.7)

**Alcance:** solo se auditaron en detalle los módulos que tocan e-CF. Para el resto, el estado es
el de su inventario (el código existe y hay pruebas), **sin auditoría funcional** en esta sesión.

| # | Módulo del encargo | Módulo(s) en el código | Auditado | Estado de auditoría |
| --- | --- | --- | --- | --- |
| 1–2 | Empresas, sucursales | organizations, control-plane | Parcial | NO VERIFICADO (sucursales no aparecen en el e-CF: EMI-006) |
| 3–5 | Usuarios, roles, permisos | users, roles, auth | Puertas ejecutadas | PARCIAL (TEST-012, TEST-020) |
| 6–7 | Clientes, proveedores | customers, suppliers | No | NO VERIFICADO |
| 8–10 | Productos, servicios, inventario | inventory, units-of-measure | No | NO VERIFICADO |
| 11 | Compras | procurement, accounts-payable | Recepción e-CF revisada | NO CUMPLIDO en e-CF (BR-015) |
| 12–14 | Ventas, cotizaciones, órdenes | sales | No | NO VERIFICADO |
| 15 | Facturación | invoices | Sí | PARCIAL (TEST-004, TEST-006; BR-005, BR-019) |
| 16–17 | Cuentas por cobrar y por pagar | collections, accounts-payable, treasury | No | NO VERIFICADO |
| 18 | Contabilidad | accounting, journal-entries, chart-of-accounts | No (lo cubre `verify:invoicing`) | NO VERIFICADO |
| 19 | Impuestos | taxes, compliance (606/607/608) | No | NO VERIFICADO |
| 20 | Reportes | reports, financial-reporting, bi | No | NO VERIFICADO |
| 21 | Gestión documental | documents, storage | No | NO VERIFICADO |
| 22 | Facturación electrónica | einvoicing, markets/do | **Sí** | PARCIAL / NO CUMPLIDO (ver la matriz) |
| 23–24 | Administración y configuración SaaS | saas, control-plane, config | Puertas ejecutadas | PARCIAL (TEST-012) |
| 25 | Integraciones externas | extensions, payment, mail, inbound-mail | No | NO VERIFICADO |

## 4. Inventario específico de e-CF (§6.8)

| Elemento | Ubicación | Conectado al flujo principal | Observación |
| --- | --- | --- | --- |
| Constructor e-CF | `einvoicing/regimes/do/ecf-xml-builder.service.ts` | Sí (adaptador DGII → outbox) | BR-005, BR-011 |
| Validador propio | `regimes/do/ecf-validator.service.ts` | Sí, antes de construir | No usa XSD (BR-001) |
| Firma | `regimes/do/ecf-signer.service.ts` | Sí | También existe `regimes/xml-signature.service.ts`, genérico para los demás regímenes |
| Autenticación DGII | `regimes/do/dgii-auth.service.ts` | Sí | |
| Transporte DGII | `regimes/do/dgii-transport.service.ts` | Sí | BR-002, BR-010, BR-013 |
| Endpoints | `regimes/do/dgii-endpoints.ts` | Sí | BR-013 |
| Entorno por inquilino | `regimes/do/dgii-config.service.ts` | Sí | BR-017 |
| Estados | `regimes/do/dgii-estado.ts` | Sí | |
| ACECF y ANECF | `regimes/do/dgii-event-xml.builder.ts`, `dgii-document-events.service.ts` | Sí (`POST einvoicing/received/approval`, `POST einvoicing/sequences/void`) | BR-012, BR-016 |
| Outbox | `services/fiscal-submission.service.ts` y `.reconciler.ts` | Sí | BR-006 |
| Secuencias | `services/fiscal-range.service.ts` | Sí | `FOR UPDATE` |
| Bóveda de certificados | `services/certificate-vault.service.ts`, `certificate-inspector.ts`, `certificate-trust.ts` | Sí | BR-018 |
| Representación impresa y QR | `invoices/services/invoice-renderer.service.ts` | Sí | BR-019 |
| Recepción de compras (IA) | `accounts-payable/bill-capture.service.ts` | Sí | BR-015 |
| Reportes 606/607/608 | `markets/do/returns/*`, `compliance/` | Sí | No auditados |
| RFCE, ARECF, servicios receptores, directorio | — | **No existen** | BR-002, BR-003, BR-004, BR-027 |
| XSD oficiales | — | **No existen** | BR-001 |
| Tablas | `fiscal_submissions`, `fiscal_document_ranges`, `fiscal_document_events`, `signing_certificates`, `fiscal_regime_settings` | — | RLS forzado (TEST-011) |
| Migración histórica | `1789640000000-DgiiSubmissionsIntoOneOutbox.ts` | — | La antigua tabla `ecf_submissions` se fusionó en el outbox común; no se encontró código abandonado de esa canalización |

## 5. Documentación interna relacionada

`docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md` (2026-09-11) afirma un ciclo e-CF «end-to-end». Esta
auditoría no lo confirma (BR-024). Las auditorías previas en `docs/auditorias/` y en la raíz
(`AUDITORIA_TECNICA.md`, `SECURITY_AUDIT_AUTHORIZATION_TENANT_ISOLATION.md`, …) tratan sobre todo de
seguridad, inquilinato y finanzas; no se revalidaron una por una.
