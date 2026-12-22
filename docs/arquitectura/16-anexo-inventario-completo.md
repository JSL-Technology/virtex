# 16-A · Anexo: inventario completo de acoplamiento

**Acompaña a:** [16 · Guía de modularización y buenas prácticas](16-guia-de-modularizacion-y-buenas-practicas.md)
**Base:** commit `c99e9b32` (2026-12-14) · generado el 2026-12-16

Este anexo contiene **todos** los datos medidos, sin resumir: la ficha de cada carpeta del backend, los
42 ciclos entre carpetas y las 1.095 excepciones de frontera con archivo y línea. La guía explica qué hacer
con cada una; este anexo sirve para comprobar que no queda ninguna fuera.

Cómo se obtuvo:

- **Fichas y ciclos:** análisis de los imports relativos de TypeScript en `apps/backend/api/src/app`, sin
  pruebas (`*.spec.ts`) ni migraciones. "Internos ajenos" cuenta imports de `entities/`, `services/`,
  `repositories/`, `dto/`, `adapters/`, `strategies/`, `parsers/` o de archivos `*.service` y `*.entity` de
  otra carpeta.
- **Excepciones de frontera:** `tools/verify/module-boundaries.mjs --report`, sin el recorte de 12 líneas por
  par que aplica el verificador.

**Es una foto del commit base, medida por módulo de producto.** El inventario con el código de ahora lo escribe
`npm run architecture:coupling-inventory` (guía, §11). El verificador mide por contexto desde el
2026-12-22 (ADR-0044). Qué fue de cada una de las 1.245 entradas de entonces —estas 1.095 y las 150 de las
reglas por carpeta— está en `tools/verify/module-boundaries.rekeys/2026-12-22-de-modulo-a-contexto.json`.

## A. Ficha por carpeta

| Carpeta | Grupo actual | Archivos | Líneas | Depende de | Dependientes | Ciclos con | Internos ajenos que importa | Archivos ≥ 600 líneas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `accounting` | contabilidad | 47 | 6458 | 16 | 20 | `journal-entries`, `audit`, `fixed-assets`, `chart-of-accounts`, `organizations` | `journal-entries` 24, `chart-of-accounts` 16, `organizations` 14, `audit` 5, `i18n` 4, `users` 3, `shared` 2, `workflows` 1, `currencies` 1 | `inflation-adjustment.service.ts` (809) |
| `accounts-payable` | compras | 45 | 7097 | 20 | 2 | — | `journal-entries` 7, `suppliers` 6, `procurement` 5, `organizations` 5, `workflows` 3, `currencies` 2, `accounting` 2, `treasury` 2, `chart-of-accounts` 2, `invoices` 1, `storage` 1 | `accounts-payable.service.ts` (2231), `bill-capture.service.ts` (620) |
| `ai` | inteligencia | 72 | 9412 | 10 | 0 | — | `shared` 3, `i18n` 2 | `copilot/copilot.service.ts` (860), `gateway/ai-gateway.service.ts` (700) |
| `analytical-reporting` | reportes | 6 | 577 | 6 | 0 | — | `dimensions` 1 | — |
| `audit` | configuracion | 17 | 1732 | 12 | 13 | `workflows`, `journal-entries`, `users`, `auth`, `accounting` | `users` 4, `workflows` 3, `journal-entries` 3, `storage` 1, `i18n` 1, `common` 1, `accounting` 1 | — |
| `auth` | identidad | 116 | 16261 | 19 | 40 | `saas`, `audit`, `i18n`, `users`, `organizations`, `roles`, `payment` | `users` 54, `organizations` 21, `audit` 18, `mail` 9, `cache` 3, `geo` 3, `saas` 2, `roles` 2, `localization` 2, `control-plane` 2, `i18n` 1, `shared` 1 | `auth.service.ts` (879), `services/registration.service.ts` (1042), `services/session.service.ts` (969) |
| `bi` | reportes | 7 | 443 | 3 | 0 | — | — | — |
| `budgets` | finanzas | 10 | 1126 | 9 | 1 | — | `journal-entries` 3, `accounting` 3, `chart-of-accounts` 3, `organizations` 1 | — |
| `cache` | plataforma | 3 | 385 | 1 | 4 | — | — | — |
| `chart-of-accounts` | contabilidad | 21 | 3558 | 13 | 19 | `journal-entries`, `localization`, `accounting`, `organizations` | `journal-entries` 8, `users` 5, `audit` 4, `accounting` 2, `organizations` 2 | `chart-of-accounts.service.ts` (1064) |
| `collections` | ventas | 11 | 1653 | 11 | 0 | — | `invoices` 10, `shared` 1, `mail` 1, `customers` 1 | `collections.service.ts` (614) |
| `common` | plataforma | 48 | 4623 | 5 | 59 | `shared`, `currencies` | `i18n` 1 | — |
| `compliance` | ventas | 8 | 1585 | 13 | 1 | `invoices` | `invoices` 3, `organizations` 3, `chart-of-accounts` 2, `audit` 1, `journal-entries` 1, `accounting` 1 | `returns/return-dataset.ts` (776) |
| `config` | plataforma | 5 | 936 | 2 | 14 | `roles`, `shared` | — | `env.validation.ts` (704) |
| `consolidation` | contabilidad | 10 | 1874 | 14 | 0 | — | `organizations` 7, `chart-of-accounts` 4, `intercompany` 2, `users` 1, `financial-reporting` 1, `i18n` 1 | `consolidation.service.ts` (1245) |
| `contracts` | plataforma | 45 | 2905 | 2 | 39 | — | — | — |
| `control-plane` | identidad | 18 | 1739 | 8 | 6 | `saas`, `organizations` | `organizations` 3, `saas` 2, `users` 1 | — |
| `core` | plataforma | 1 | 51 | 1 | 1 | — | — | — |
| `currencies` | plataforma | 28 | 3592 | 8 | 14 | `common` | `organizations` 3, `shared` 1 | — |
| `customer-service` | ventas | 12 | 472 | 9 | 0 | — | `users` 3, `customers` 2, `invoices` 1 | — |
| `customers` | ventas | 24 | 3059 | 16 | 7 | `invoices` | `journal-entries` 4, `users` 3, `organizations` 3, `invoices` 2, `chart-of-accounts` 2, `treasury` 2, `accounting` 1, `saas` 1, `localization` 1 | `customer-payments.service.ts` (942) |
| `dashboard` | reportes | 16 | 1241 | 13 | 0 | — | `organizations` 2, `chart-of-accounts` 2, `invoices` 1, `users` 1, `inventory` 1, `accounting` 1, `financial-reporting` 1 | — |
| `data-transfer` | configuracion | 6 | 1038 | 6 | 0 | — | `i18n` 1 | `data-transfer.service.ts` (684) |
| `database` | plataforma | 2 | 355 | 0 | 1 | — | — | — |
| `datasheets` | reportes | 12 | 1832 | 19 | 0 | — | `users` 5, `invoices` 5, `organizations` 5, `inventory` 3, `accounts-payable` 3, `customers` 2, `hcm` 2, `budgets` 2, `chart-of-accounts` 2, `roles` 1, `financial-reporting` 1, `treasury` 1, `accounting` 1 | — |
| `dimensions` | contabilidad | 9 | 839 | 7 | 2 | — | `chart-of-accounts` 2, `organizations` 1 | — |
| `documents` | configuracion | 6 | 793 | 7 | 0 | — | `storage` 2 | — |
| `einvoicing` | ventas | 101 | 21160 | 14 | 3 | `invoices`, `localization`, `pos` | `organizations` 20, `invoices` 19, `customers` 10, `cache` 2, `shared` 2, `pos` 2, `i18n` 1 | `regimes/do/dgii.adapter.ts` (1078), `regimes/do/ecf-xml-builder.service.ts` (1055), `services/fiscal-contingency.service.ts` (612), `services/fiscal-submission.service.ts` (1372) |
| `extensions` | configuracion | 18 | 2361 | 6 | 0 | — | `organizations` 2 | — |
| `financial-reporting` | contabilidad | 7 | 1525 | 9 | 5 | — | `chart-of-accounts` 4, `accounting` 2, `organizations` 2, `audit` 1 | `financial-reporting.service.ts` (1004) |
| `fixed-assets` | contabilidad | 32 | 9447 | 12 | 1 | `accounting` | `journal-entries` 14, `accounting` 5, `i18n` 3, `chart-of-accounts` 2, `organizations` 1, `shared` 1, `common` 1 | `capitalization.service.ts` (1162), `depreciation.service.ts` (965), `dto/fixed-asset.dto.ts` (772), `fixed-asset-events.service.ts` (1553), `fixed-assets.service.ts` (963), `tax-book.service.ts` (679) |
| `geo` | identidad | 3 | 161 | 4 | 1 | — | — | — |
| `hcm` | rrhh | 11 | 1337 | 9 | 2 | — | `common` 3, `localization` 3, `audit` 1 | — |
| `health` | plataforma | 2 | 108 | 2 | 0 | — | — | — |
| `i18n` | plataforma | 12 | 1998 | 1 | 63 | `auth` | `auth` 1 | — |
| `inbound-mail` | configuracion | 7 | 909 | 7 | 0 | — | `storage` 2 | — |
| `intercompany` | contabilidad | 6 | 865 | 12 | 1 | — | `organizations` 3, `journal-entries` 3, `accounting` 1, `chart-of-accounts` 1, `i18n` 1 | — |
| `inventory` | inventario | 32 | 5263 | 11 | 10 | `supply-chain` | `supply-chain` 12, `journal-entries` 5, `common` 3, `organizations` 3, `storage` 1 | `inventory-adjustments.service.ts` (631) |
| `invoices` | ventas | 28 | 8488 | 21 | 13 | `einvoicing`, `customers`, `localization`, `compliance` | `einvoicing` 11, `organizations` 9, `customers` 4, `journal-entries` 4, `inventory` 3, `localization` 3, `shared` 2, `i18n` 2, `chart-of-accounts` 2, `accounting` 2, `currencies` 1, `mail` 1, `saas` 1, `price-lists` 1, `taxes` 1, `storage` 1 | `entities/invoice.entity.ts` (645), `invoices.service.ts` (2938), `services/invoice-renderer.service.ts` (617) |
| `journal-entries` | contabilidad | 49 | 7701 | 17 | 16 | `accounting`, `chart-of-accounts`, `audit` | `accounting` 12, `chart-of-accounts` 8, `organizations` 7, `users` 4, `i18n` 4, `audit` 4, `workflows` 3, `shared` 2, `dimensions` 2, `storage` 2, `common` 1, `saas` 1 | `journal-entries.service.ts` (1692), `services/journal-query.service.ts` (735) |
| `legal` | identidad | 5 | 190 | 3 | 0 | — | — | — |
| `localization` | configuracion | 40 | 4076 | 11 | 10 | `organizations`, `chart-of-accounts`, `taxes`, `invoices`, `einvoicing` | `organizations` 5, `taxes` 4, `chart-of-accounts` 2, `invoices` 1, `i18n` 1 | `services/localization.service.ts` (607) |
| `mail` | plataforma | 8 | 1323 | 3 | 6 | `users` | `i18n` 3, `users` 1 | — |
| `manufacturing` | inventario | 13 | 766 | 6 | 0 | — | `common` 4 | — |
| `markets` | plataforma | 279 | 16436 | 1 | 4 | — | — | `do/returns/itbis-it1.ts` (669) |
| `metrics` | plataforma | 3 | 111 | 3 | 2 | — | — | — |
| `my-work` | reportes | 6 | 245 | 4 | 0 | — | — | — |
| `notifications` | configuracion | 11 | 1209 | 11 | 2 | — | `push-notifications` 3, `users` 2, `i18n` 1, `shared` 1 | — |
| `organizations` | identidad | 43 | 4880 | 15 | 53 | `shared`, `auth`, `users`, `roles`, `saas`, `chart-of-accounts`, `localization`, `control-plane`, `accounting` | `auth` 6, `saas` 3, `control-plane` 3, `storage` 2, `users` 2, `chart-of-accounts` 2, `roles` 1, `localization` 1, `mail` 1, `i18n` 1 | — |
| `overview` | reportes | 4 | 486 | 8 | 0 | — | `audit` 2, `users` 2, `invoices` 2, `accounts-payable` 2, `accounting` 2 | — |
| `payment` | identidad | 13 | 2270 | 11 | 1 | `auth` | `saas` 6, `organizations` 5, `control-plane` 2, `audit` 2, `metrics` 2 | `adapters/stripe-payment.adapter.ts` (1030) |
| `payroll` | rrhh | 30 | 4701 | 12 | 0 | — | `hcm` 7, `common` 6, `journal-entries` 4, `organizations` 2, `audit` 1, `accounting` 1 | `services/payroll-run.service.ts` (902) |
| `pos` | ventas | 22 | 3490 | 11 | 1 | `einvoicing` | `einvoicing` 12, `invoices` 7, `organizations` 2, `price-lists` 1, `inventory` 1 | `pos.service.ts` (945) |
| `price-lists` | ventas | 9 | 661 | 8 | 2 | — | `inventory` 1, `organizations` 1, `users` 1 | — |
| `procurement` | compras | 40 | 5825 | 14 | 1 | — | `common` 9, `suppliers` 4, `inventory` 2, `shared` 1 | `purchase-orders.service.ts` (721) |
| `projects` | configuracion | 12 | 634 | 6 | 0 | — | `common` 3 | — |
| `push-notifications` | configuracion | 6 | 259 | 3 | 1 | — | `users` 1 | — |
| `queues` | plataforma | 1 | 27 | 1 | 0 | — | — | — |
| `reconciliation` | finanzas | 25 | 4456 | 12 | 0 | — | `journal-entries` 5, `organizations` 3, `treasury` 3, `chart-of-accounts` 3, `accounting` 1, `i18n` 1 | `reconciliation.service.ts` (2021) |
| `relationship-map` | reportes | 8 | 1857 | 5 | 0 | — | — | `document-flow.service.ts` (634) |
| `reports` | reportes | 10 | 1005 | 12 | 0 | — | `journal-entries` 6, `invoices` 4, `financial-reporting` 1, `chart-of-accounts` 1, `customers` 1, `accounting` 1 | — |
| `roles` | identidad | 10 | 747 | 8 | 7 | `organizations`, `auth`, `users`, `config` | `organizations` 1, `auth` 1, `users` 1, `i18n` 1 | — |
| `saas` | identidad | 25 | 2517 | 11 | 15 | `control-plane`, `organizations`, `users`, `auth` | `organizations` 4, `users` 2, `control-plane` 1, `notifications` 1, `mail` 1, `metrics` 1, `auth` 1 | `saas.service.ts` (799) |
| `sales` | ventas | 17 | 1790 | 12 | 0 | — | `customers` 7, `users` 6, `invoices` 4, `organizations` 3, `shared` 2, `inventory` 1, `currencies` 1 | — |
| `search` | plataforma | 4 | 110 | 3 | 0 | — | — | — |
| `security` | plataforma | 12 | 562 | 2 | 67 | `shared` | — | — |
| `shared` | plataforma | 73 | 5341 | 6 | 68 | `security`, `organizations`, `common`, `config` | `organizations` 4 | — |
| `storage` | plataforma | 11 | 757 | 5 | 10 | — | — | — |
| `suppliers` | compras | 12 | 1133 | 10 | 2 | — | `organizations` 1, `users` 1, `saas` 1, `localization` 1 | — |
| `supply-chain` | inventario | 15 | 872 | 7 | 1 | `inventory` | `common` 3, `inventory` 2 | — |
| `taxes` | configuracion | 6 | 294 | 8 | 2 | `localization` | `localization` 1, `organizations` 1, `users` 1 | — |
| `treasury` | finanzas | 18 | 2931 | 11 | 4 | — | `journal-entries` 5, `organizations` 3, `chart-of-accounts` 3, `accounting` 2, `common` 1, `i18n` 1 | `treasury.service.ts` (810) |
| `units-of-measure` | inventario | 7 | 237 | 5 | 0 | — | — | — |
| `users` | identidad | 26 | 3454 | 11 | 24 | `organizations`, `roles`, `saas`, `mail`, `auth`, `audit` | `organizations` 11, `auth` 7, `roles` 6, `audit` 3, `mail` 2, `saas` 2, `storage` 2, `i18n` 1 | `users.service.ts` (1245) |
| `websockets` | plataforma | 5 | 468 | 3 | 4 | — | — | — |
| `workflow-engine` | configuracion | 28 | 5408 | 8 | 2 | — | `notifications` 2 | `validation/workflow-graph.validator.ts` (704), `workflow-engine.service.ts` (782) |
| `workflows` | configuracion | 11 | 1228 | 8 | 6 | `audit` | `audit` 2 | — |

## B. Los 42 ciclos entre carpetas

Cada fila es un par de carpetas que se importan mutuamente. "Imports A → B" cuenta los imports de A hacia B.

| # | Carpeta A | Carpeta B | Imports A → B | Imports B → A | Grupo A | Grupo B | Lo detecta el verificador hoy | Frente que lo resuelve |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `auth` | `users` | 58 | 16 | identidad | identidad | No (mismo grupo) | §4.4 |
| 2 | `accounting` | `journal-entries` | 28 | 16 | contabilidad | contabilidad | No (mismo grupo) | §4.7 |
| 3 | `auth` | `organizations` | 22 | 18 | identidad | identidad | No (mismo grupo) | §4.4 |
| 4 | `auth` | `i18n` | 33 | 1 | identidad | plataforma | Sí, como ciclo entre grupos | §4.6 |
| 5 | `einvoicing` | `invoices` | 19 | 15 | ventas | ventas | No (mismo grupo) | §4.8 |
| 6 | `organizations` | `shared` | 23 | 4 | identidad | plataforma | Sí, como ciclo entre grupos | §4.6 |
| 7 | `accounting` | `chart-of-accounts` | 20 | 2 | contabilidad | contabilidad | No (mismo grupo) | §4.7 |
| 8 | `audit` | `auth` | 2 | 19 | configuracion | identidad | Sí, como ciclo entre grupos | §4.18 |
| 9 | `chart-of-accounts` | `journal-entries` | 9 | 11 | contabilidad | contabilidad | No (mismo grupo) | §4.7 |
| 10 | `accounting` | `organizations` | 18 | 1 | contabilidad | identidad | Sí, como ciclo entre grupos | §4.3 |
| 11 | `auth` | `saas` | 16 | 2 | identidad | identidad | No (mismo grupo) | §4.4, §4.5 |
| 12 | `organizations` | `users` | 5 | 13 | identidad | identidad | No (mismo grupo) | §4.4 |
| 13 | `einvoicing` | `pos` | 3 | 13 | ventas | ventas | No (mismo grupo) | §4.8, §4.19 |
| 14 | `common` | `currencies` | 1 | 14 | plataforma | plataforma | No (mismo grupo) | §4.6 |
| 15 | `inventory` | `supply-chain` | 12 | 2 | inventario | inventario | No (mismo grupo) | §4.17 |
| 16 | `auth` | `roles` | 5 | 8 | identidad | identidad | No (mismo grupo) | §4.4 |
| 17 | `security` | `shared` | 1 | 11 | plataforma | plataforma | No (mismo grupo) | §4.6 |
| 18 | `control-plane` | `saas` | 8 | 3 | identidad | identidad | No (mismo grupo) | §4.5 |
| 19 | `organizations` | `saas` | 7 | 4 | identidad | identidad | No (mismo grupo) | §4.4, §4.5 |
| 20 | `accounting` | `fixed-assets` | 2 | 8 | contabilidad | contabilidad | No (mismo grupo) | §4.7 |
| 21 | `audit` | `journal-entries` | 5 | 5 | configuracion | contabilidad | Sí, como ciclo entre grupos | §4.18 |
| 22 | `auth` | `payment` | 3 | 7 | identidad | identidad | No (mismo grupo) | §4.4, §4.5 |
| 23 | `invoices` | `localization` | 9 | 1 | ventas | configuracion | Sí, como ciclo entre grupos | §4.8 |
| 24 | `localization` | `organizations` | 7 | 3 | configuracion | identidad | Sí, como ciclo entre grupos | §4.3, §4.8 |
| 25 | `accounting` | `audit` | 8 | 1 | contabilidad | configuracion | Sí, como ciclo entre grupos | §4.18 |
| 26 | `roles` | `users` | 2 | 7 | identidad | identidad | No (mismo grupo) | §4.4 |
| 27 | `audit` | `workflows` | 5 | 3 | configuracion | configuracion | No (mismo grupo) | §4.9, §4.18 |
| 28 | `audit` | `users` | 4 | 4 | configuracion | identidad | Sí, como ciclo entre grupos | §4.18 |
| 29 | `common` | `shared` | 2 | 6 | plataforma | plataforma | No (mismo grupo) | §4.6 |
| 30 | `control-plane` | `organizations` | 3 | 4 | identidad | identidad | No (mismo grupo) | §4.4 |
| 31 | `customers` | `invoices` | 2 | 5 | ventas | ventas | No (mismo grupo) | §4.19 |
| 32 | `saas` | `users` | 2 | 5 | identidad | identidad | No (mismo grupo) | §4.5 |
| 33 | `localization` | `taxes` | 5 | 1 | configuracion | configuracion | No (mismo grupo) | §4.8 |
| 34 | `chart-of-accounts` | `localization` | 1 | 4 | contabilidad | configuracion | Sí, como ciclo entre grupos | §4.7, §4.8 |
| 35 | `chart-of-accounts` | `organizations` | 2 | 3 | contabilidad | identidad | Sí, como ciclo entre grupos | §4.3 |
| 36 | `compliance` | `invoices` | 3 | 1 | ventas | ventas | No (mismo grupo) | §4.8 |
| 37 | `mail` | `users` | 1 | 3 | plataforma | identidad | Sí, como ciclo entre grupos | §4.11 |
| 38 | `einvoicing` | `localization` | 1 | 2 | ventas | configuracion | Sí, como ciclo entre grupos | §4.8 |
| 39 | `organizations` | `roles` | 2 | 1 | identidad | identidad | No (mismo grupo) | §4.4 |
| 40 | `common` | `markets` | 1 | 1 | plataforma | plataforma | No (mismo grupo) | §4.6 |
| 41 | `config` | `roles` | 1 | 1 | plataforma | identidad | Sí, como ciclo entre grupos | §4.6 |
| 42 | `config` | `shared` | 1 | 1 | plataforma | plataforma | No (mismo grupo) | §4.6, §4.23 |

## C. Cada par de grupos y el frente que lo resuelve

Agrupa las 1.095 excepciones de la sección D por grupo de origen y de destino (cifras de la línea base, producción y pruebas juntas).

| Origen → destino | Excepciones | Frente que lo resuelve |
| --- | --- | --- |
| compras → configuracion | 9 (private-import 8, cross-module-transaction 1) | §4.9 (aprobaciones), §4.18 (auditoría), §4.8 (fiscal), §4.3 |
| compras → contabilidad | 75 (forbidden-dependency 34, private-import 29, cross-module-transaction 12) | §4.2 (puerto de contabilización), §4.7 (contratos de Ledger) |
| compras → finanzas | 3 (private-import 3) | §4.12 (tesorería) |
| compras → identidad | 16 (private-import 14, cross-module-transaction 2) | §4.4 (contratos de usuario y organización), §4.3 (configuración por módulo) |
| compras → inventario | 11 (private-import 2, cross-module-transaction 9) | §4.1 (unidad de trabajo), §4.17 (inventario) |
| compras → plataforma | 1 (foreign-entity-registration 1) | §4.6 (plataforma), §4.1 (unidad de trabajo) |
| compras → ventas | 5 (forbidden-dependency 2, private-import 2, cross-module-transaction 1) | §4.19 (ventas) |
| configuracion → AuditModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| configuracion → AuthModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| configuracion → ChartOfAccountsModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| configuracion → contabilidad | 65 (forbidden-dependency 32, private-import 29, module-cycle 1, cross-module-transaction 3) | §4.7, §4.8, §4.18 (ajustes de auditoría a Ledger) |
| configuracion → finanzas | 4 (forbidden-dependency 2, private-import 2) | §4.12 (tesorería) |
| configuracion → identidad | 26 (private-import 25, module-cycle 1) | §4.4, §4.11 |
| configuracion → ventas | 5 (forbidden-dependency 3, private-import 1, module-cycle 1) | §4.8 (localización y fiscal sin depender de facturas) |
| contabilidad → AuditModule | 2 (forward-ref 2) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| contabilidad → AuthModule | 2 (forward-ref 2) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| contabilidad → ChartOfAccountsModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| contabilidad → JournalEntriesModule | 3 (forward-ref 3) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| contabilidad → WorkflowsModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| contabilidad → configuracion | 54 (private-import 46, cross-module-transaction 8) | §4.9 (aprobaciones), §4.18 (auditoría), §4.8 (fiscal), §4.3 |
| contabilidad → identidad | 86 (private-import 81, module-cycle 1, foreign-entity-registration 2, cross-module-transaction 2) | §4.4 (contratos de usuario y organización), §4.3 (configuración por módulo) |
| finanzas → configuracion | 6 (private-import 6) | §4.9 (aprobaciones), §4.18 (auditoría), §4.8 (fiscal), §4.3 |
| finanzas → contabilidad | 80 (private-import 67, foreign-entity-registration 2, cross-module-transaction 11) | §4.2 (puerto de contabilización), §4.7 (contratos de Ledger) |
| finanzas → identidad | 12 (private-import 12) | §4.4 (contratos de usuario y organización), §4.3 (configuración por módulo) |
| identidad → AuditModule | 2 (forward-ref 2) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| identidad → AuthModule | 4 (forward-ref 4) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| identidad → OrganizationsModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| identidad → PaymentModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| identidad → UsersModule | 2 (forward-ref 2) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| identidad → configuracion | 72 (forbidden-dependency 38, private-import 32, cross-module-transaction 2) | §4.3, §4.4 (`Organization` sin `FiscalRegion` ni `Plan`), §4.18 |
| identidad → contabilidad | 7 (forbidden-dependency 4, private-import 3) | §4.3 (cuentas por defecto fuera de identidad) |
| identidad → plataforma | 1 (module-cycle 1) | §4.6 |
| inventario → configuracion | 2 (private-import 2) | §4.9 (aprobaciones), §4.18 (auditoría), §4.8 (fiscal), §4.3 |
| inventario → contabilidad | 44 (forbidden-dependency 21, private-import 20, cross-module-transaction 3) | §4.2 (puerto de contabilización), §4.7 (contratos de Ledger) |
| inventario → identidad | 7 (private-import 6, cross-module-transaction 1) | §4.4 (contratos de usuario y organización), §4.3 (configuración por módulo) |
| plataforma → identidad | 26 (forbidden-dependency 12, private-import 12, cross-module-transaction 2) | §4.6 |
| plataforma → ventas | 2 (forbidden-dependency 1, private-import 1) | §4.6 |
| reportes → AccountingModule | 1 (forward-ref 1) | §4.13 (modelo de lectura) |
| reportes → CurrenciesModule | 1 (forward-ref 1) | §4.13 (modelo de lectura) |
| reportes → FinancialReportingModule | 1 (forward-ref 1) | §4.13 (modelo de lectura) |
| reportes → TreasuryModule | 1 (forward-ref 1) | §4.13 (modelo de lectura) |
| reportes → compras | 16 (forbidden-dependency 7, private-import 7, foreign-entity-registration 2) | §4.13 (modelo de lectura) |
| reportes → configuracion | 4 (private-import 3, foreign-entity-registration 1) | §4.13 (modelo de lectura) |
| reportes → contabilidad | 58 (forbidden-dependency 31, private-import 26, foreign-entity-registration 1) | §4.13 (modelo de lectura) |
| reportes → finanzas | 8 (forbidden-dependency 4, private-import 3, foreign-entity-registration 1) | §4.13 (modelo de lectura) |
| reportes → identidad | 22 (private-import 21, foreign-entity-registration 1) | §4.13 (modelo de lectura) |
| reportes → inventario | 14 (forbidden-dependency 7, private-import 6, foreign-entity-registration 1) | §4.13 (modelo de lectura) |
| reportes → rrhh | 4 (forbidden-dependency 2, private-import 2) | §4.13 (modelo de lectura) |
| reportes → ventas | 46 (forbidden-dependency 24, private-import 22) | §4.13 (modelo de lectura) |
| rrhh → AccountingModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| rrhh → AuthModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| rrhh → JournalEntriesModule | 1 (forward-ref 1) | §4.15 y el frente del módulo destino (cada `forwardRef` es un ciclo) |
| rrhh → configuracion | 9 (private-import 9) | §4.9 (aprobaciones), §4.18 (auditoría), §4.8 (fiscal), §4.3 |
| rrhh → contabilidad | 22 (forbidden-dependency 8, private-import 6, cross-module-transaction 8) | §4.2 (puerto de contabilización), §4.7 (contratos de Ledger) |
| rrhh → identidad | 4 (private-import 2, cross-module-transaction 2) | §4.4 (contratos de usuario y organización), §4.3 (configuración por módulo) |
| ventas → configuracion | 16 (private-import 15, foreign-entity-registration 1) | §4.9 (aprobaciones), §4.18 (auditoría), §4.8 (fiscal), §4.3 |
| ventas → contabilidad | 125 (forbidden-dependency 58, private-import 51, cross-module-transaction 16) | §4.2 (puerto de contabilización), §4.7 (contratos de Ledger) |
| ventas → finanzas | 3 (private-import 3) | §4.12 (tesorería) |
| ventas → identidad | 81 (private-import 75, foreign-entity-registration 2, cross-module-transaction 4) | §4.4 (contratos de usuario y organización), §4.3 (configuración por módulo) |
| ventas → inventario | 11 (private-import 6, cross-module-transaction 5) | §4.1 (unidad de trabajo), §4.17 (inventario) |
| ventas → plataforma | 4 (cross-module-transaction 4) | §4.6 (plataforma), §4.1 (unidad de trabajo) |

## D. Excepciones de frontera, completas

Nombres de regla: `private-import` (import del interior de otro módulo), `forbidden-dependency` (dependencia que el
grafo destino no permite), `module-cycle` (ciclo entre grupos), `foreign-entity-registration` (registrar una
entidad de otro dueño), `cross-module-transaction` (pasar `EntityManager` o `QueryRunner` a otro módulo) y
`forward-ref` (`forwardRef` en un `@Module`). El sufijo `:spec` indica que la excepción está en una prueba.

### private-import (428)

**ventas → identidad** (61)

```text
compliance/compliance.module.ts:10  ../organizations/entities/organization.entity
compliance/returns/return-dataset.ts:19  ../../organizations/entities/organization.entity
compliance/returns/returns.service.ts:7  ../../organizations/entities/organization.entity
customer-service/cases.controller.ts:3  ../users/entities/user.entity/user.entity
customer-service/entities/case.entity.ts:3  ../../users/entities/user.entity/user.entity
customer-service/entities/customer-portal-account.entity.ts:3  ../../users/entities/user.entity/user.entity
customers/customer-groups.controller.ts:5  ../users/entities/user.entity/user.entity
customers/customer-payments.service.ts:22  ../organizations/entities/organization-settings.entity
customers/customers.controller.ts:18  ../users/entities/user.entity/user.entity
customers/customers.service.ts:10  ../saas/saas.service
customers/customers.service.ts:11  ../saas/enums/saas-resource.enum
customers/entities/customer-payment.entity.ts:13  ../../organizations/entities/organization.entity
customers/entities/customer.entity.ts:1  ../../organizations/entities/organization.entity
customers/entities/customer.entity.ts:17  ../../users/entities/user.entity/user.entity
einvoicing/einvoicing.module.ts:8  ../organizations/entities/organization.entity
einvoicing/einvoicing.module.ts:9  ../organizations/entities/organization-settings.entity
einvoicing/entities/fiscal-document-event.entity.ts:12  ../../organizations/entities/organization.entity
einvoicing/entities/fiscal-document-range.entity.ts:10  ../../organizations/entities/organization.entity
einvoicing/entities/fiscal-regime-settings.entity.ts:2  ../../organizations/entities/organization.entity
einvoicing/entities/signing-certificate.entity.ts:2  ../../organizations/entities/organization.entity
einvoicing/regimes/ar/afip.builder.ts:2  ../../../organizations/entities/organization.entity
einvoicing/regimes/br/nfe.builder.ts:3  ../../../organizations/entities/organization.entity
einvoicing/regimes/cl/sii.builder.ts:3  ../../../organizations/entities/organization.entity
einvoicing/regimes/co/dian.builder.ts:4  ../../../organizations/entities/organization.entity
einvoicing/regimes/do/dgii-document-events.service.ts:11  ../../../organizations/entities/organization.entity
einvoicing/regimes/do/dgii.adapter.ts:8  ../../../organizations/entities/organization.entity
einvoicing/regimes/ec/sri.builder.ts:3  ../../../organizations/entities/organization.entity
einvoicing/regimes/fiscal-regime.registry.ts:3  ../../organizations/entities/organization.entity
einvoicing/regimes/mx/cfdi.adapter.ts:5  ../../../organizations/entities/organization.entity
einvoicing/regimes/mx/cfdi.builder.ts:3  ../../../organizations/entities/organization.entity
einvoicing/regimes/pe/sunat.builder.ts:4  ../../../organizations/entities/organization.entity
einvoicing/regimes/regime-adapter.base.ts:2  ../../organizations/entities/organization.entity
einvoicing/services/fiscal-regime-settings.service.ts:6  ../../organizations/entities/organization.entity
einvoicing/services/signing-readiness.service.ts:5  ../../organizations/entities/organization.entity
invoices/entities/invoice.entity.ts:17  ../../organizations/entities/organization.entity
invoices/invoices.controller.ts:34  ../saas/decorators/plan-limit.decorator
invoices/invoices.controller.ts:35  ../saas/guards/plan-limit-check.guard
invoices/invoices.controller.ts:36  ../saas/enums/saas-resource.enum
invoices/invoices.module.ts:20  ../organizations/entities/organization.entity
invoices/invoices.service.ts:50  ../organizations/entities/organization.entity
invoices/invoices.service.ts:51  ../organizations/services/org-settings.service
invoices/invoices.service.ts:56  ../saas/saas.service
invoices/invoices.service.ts:57  ../saas/enums/saas-resource.enum
invoices/services/invoice-posting.service.ts:19  ../../organizations/services/org-settings.service
invoices/services/invoice-posting.service.ts:22  ../../organizations/entities/organization-settings.entity
invoices/services/invoice-renderer.service.ts:8  ../../organizations/entities/organization.entity
invoices/services/withholding-resolver.service.ts:4  ../../organizations/entities/organization.entity
invoices/services/withholding-resolver.service.ts:5  ../../organizations/entities/organization-settings.entity
pos/entities/pos-sale.entity.ts:12  ../../organizations/entities/organization.entity
pos/entities/pos-shift.entity.ts:14  ../../organizations/entities/organization.entity
price-lists/entities/price-list.entity.ts:2  ../../organizations/entities/organization.entity
price-lists/price-lists.controller.ts:8  ../users/entities/user.entity/user.entity
sales/controllers/leads.controller.ts:5  ../../users/entities/user.entity/user.entity
sales/controllers/opportunities.controller.ts:4  ../../users/entities/user.entity/user.entity
sales/entities/activity.entity.ts:3  ../../users/entities/user.entity/user.entity
sales/entities/lead.entity.ts:4  ../../users/entities/user.entity/user.entity
sales/entities/opportunity.entity.ts:4  ../../users/entities/user.entity/user.entity
sales/entities/quote.entity.ts:3  ../../organizations/entities/organization.entity
sales/entities/quote.entity.ts:5  ../../users/entities/user.entity/user.entity
sales/sales.module.ts:22  ../organizations/entities/organization-settings.entity
sales/services/quotes.service.ts:16  ../../organizations/entities/organization-settings.entity
```
**contabilidad → identidad** (54)

```text
accounting/accounting.controller.ts:18  ../users/entities/user.entity/user.entity
accounting/entities/accounting-period.entity.ts:3  ../../organizations/entities/organization.entity
accounting/entities/fiscal-year.entity.ts:3  ../../organizations/entities/organization.entity
accounting/entities/ledger-mapping-rule.entity.ts:3  ../../organizations/entities/organization.entity
accounting/entities/ledger.entity.ts:2  ../../organizations/entities/organization.entity
accounting/fiscal-calendar.service.ts:4  ../organizations/entities/organization.entity
accounting/fiscal-year-archiving.service.ts:8  ../organizations/entities/organization-settings.entity
accounting/handlers/organization-provisioning.handler.ts:6  ../../organizations/entities/organization.entity
accounting/inflation-adjustment.service.ts:17  ../organizations/entities/organization-settings.entity
accounting/ledger-mapping.controller.ts:5  ../users/entities/user.entity/user.entity
accounting/ledgers.controller.ts:5  ../users/entities/user.entity/user.entity
accounting/provisioning/bookkeeping-reprovisioning.service.ts:3  ../../organizations/entities/organization.entity
accounting/provisioning/bookkeeping-reprovisioning.service.ts:4  ../../organizations/entities/organization-settings.entity
accounting/provisioning/tenant-bookkeeping.provisioner.ts:11  ../../organizations/entities/organization.entity
accounting/provisioning/tenant-bookkeeping.provisioner.ts:12  ../../organizations/entities/organization-settings.entity
accounting/result-transfer.service.ts:9  ../organizations/entities/organization-settings.entity
accounting/services/currency-revaluation.service.ts:6  ../../organizations/services/org-settings.service
chart-of-accounts/account-history.controller.ts:6  ../users/entities/user.entity/user.entity
chart-of-accounts/account-segments.controller.ts:4  ../users/entities/user.entity/user.entity
chart-of-accounts/chart-of-accounts.controller.ts:22  ../users/entities/user.entity/user.entity
chart-of-accounts/entities/account-history.entity.ts:12  ../../users/entities/user.entity/user.entity
chart-of-accounts/entities/account-segment-definition.entity.ts:2  ../../organizations/entities/organization.entity
chart-of-accounts/entities/account.entity.ts:16  ../../organizations/entities/organization.entity
chart-of-accounts/entities/account.entity.ts:17  ../../users/entities/user.entity/user.entity
consolidation/consolidation-mapping.controller.ts:7  ../users/entities/user.entity/user.entity
consolidation/consolidation-mapping.service.ts:7  ../organizations/entities/organization-subsidiary.entity
consolidation/consolidation.controller.ts:10  ../saas/guards/feature-flag.guard
consolidation/consolidation.module.ts:6  ../organizations/entities/organization.entity
consolidation/consolidation.module.ts:7  ../organizations/entities/organization-subsidiary.entity
consolidation/consolidation.module.ts:13  ../organizations/entities/organization-settings.entity
consolidation/consolidation.service.ts:4  ../organizations/entities/organization.entity
consolidation/consolidation.service.ts:12  ../organizations/entities/organization-settings.entity
consolidation/entities/consolidation-map.entity.ts:2  ../../organizations/entities/organization.entity
dimensions/entities/dimension.entity.ts:2  ../../organizations/entities/organization.entity
financial-reporting/financial-reporting.service.ts:10  ../organizations/entities/organization-settings.entity
financial-reporting/financial-reporting.service.ts:11  ../organizations/services/org-settings.service
fixed-assets/depreciation.service.ts:12  ../organizations/services/org-settings.service
intercompany/entities/intercompany-transaction.entity.ts:10  ../../organizations/entities/organization.entity
intercompany/intercompany.controller.ts:11  ../auth/guards/jwt/jwt.guard
intercompany/intercompany.service.ts:7  ../organizations/entities/organization.entity
intercompany/intercompany.service.ts:8  ../organizations/entities/organization-settings.entity
journal-entries/adjustments.controller.ts:4  ../users/entities/user.entity/user.entity
journal-entries/adjustments.service.ts:14  ../organizations/entities/organization-settings.entity
journal-entries/entities/journal-entry-attachment.entity.ts:4  ../../users/entities/user.entity/user.entity
journal-entries/entities/journal-entry-import-batch.entity.ts:10  ../../organizations/entities/organization.entity
journal-entries/entities/journal-entry-template.entity.ts:2  ../../organizations/entities/organization.entity
journal-entries/entities/journal-entry.entity.ts:16  ../../organizations/entities/organization.entity
journal-entries/entities/journal.entity.ts:3  ../../organizations/entities/organization.entity
journal-entries/journal-entries.service.ts:47  ../organizations/entities/organization-settings.entity
journal-entries/journal-entries.service.ts:50  ../saas/saas.service
journal-entries/journal-entries.service.ts:51  ../saas/enums/saas-resource.enum
journal-entries/journal-entry-templates.controller.ts:16  ../users/entities/user.entity/user.entity
journal-entries/ledger-narrative.service.ts:5  ../organizations/entities/organization.entity
journal-entries/recurring-journal-entries.controller.ts:16  ../users/entities/user.entity/user.entity
```
**finanzas → contabilidad** (32)

```text
budgets/budget-control.service.ts:7  ../journal-entries/entities/journal-entry-line.entity
budgets/budget-control.service.ts:8  ../accounting/entities/ledger.entity
budgets/budget-control.service.ts:9  ../chart-of-accounts/entities/account.entity
budgets/budgets.module.ts:9  ../journal-entries/entities/journal-entry-line.entity
budgets/budgets.module.ts:10  ../accounting/entities/ledger.entity
budgets/budgets.service.ts:10  ../journal-entries/entities/journal-entry-line.entity
budgets/budgets.service.ts:13  ../accounting/entities/ledger.entity
budgets/budgets.service.ts:14  ../chart-of-accounts/entities/account.entity
budgets/entities/budget-line.entity.ts:2  ../../chart-of-accounts/entities/account.entity
reconciliation/entities/reconciliation-match-line.entity.ts:11  ../../journal-entries/entities/journal-entry-line.entity
reconciliation/entities/reconciliation-rule.entity.ts:12  ../../chart-of-accounts/entities/account.entity
reconciliation/reconciliation.service.ts:36  ../chart-of-accounts/entities/account.entity
reconciliation/reconciliation.service.ts:37  ../accounting/entities/ledger.entity
reconciliation/reconciliation.service.ts:38  ../journal-entries/entities/journal.entity
reconciliation/reconciliation.service.ts:39  ../journal-entries/accounting-posting.port
reconciliation/reconciliation.service.ts:40  ../journal-entries/services/journal-query.service
reconciliation/reconciliation.service.ts:41  ../journal-entries/dto/create-journal-entry.dto
reconciliation/reconciliation.service.ts:42  ../journal-entries/ledger-narrative.service
reconciliation/reconciliation.service.ts:44  ../chart-of-accounts/account-balances.service
treasury/entities/bank-account.entity.ts:12  ../../chart-of-accounts/entities/account.entity
treasury/entities/bank-account.entity.ts:13  ../../journal-entries/entities/journal-entry.entity
treasury/entities/bank-transfer.entity.ts:12  ../../journal-entries/entities/journal-entry.entity
treasury/treasury.controller.ts:31  ../accounting/guards/period-lock.guard
treasury/treasury.service.ts:12  ../journal-entries/entities/journal.entity
treasury/treasury.service.ts:13  ../accounting/entities/ledger.entity
treasury/treasury.service.ts:14  ../chart-of-accounts/entities/account.entity
treasury/treasury.service.ts:16  ../chart-of-accounts/enums/account-enums
treasury/treasury.service.ts:17  ../journal-entries/accounting-posting.port
treasury/treasury.service.ts:21  ../journal-entries/dto/create-journal-entry.dto
treasury/treasury.service.ts:30  ../chart-of-accounts/account-balances.service
treasury/treasury.service.ts:33  ../accounting/fiscal-calendar.service
treasury/treasury.service.ts:35  ../journal-entries/ledger-narrative.service
```
**identidad → configuracion** (28)

```text
auth/auth-mfa.controller.ts:43  ../audit/audit.service
auth/auth-mfa.controller.ts:44  ../audit/entities/audit-log.entity
auth/auth-session.controller.ts:22  ../audit/audit.service
auth/auth-session.controller.ts:23  ../audit/entities/audit-log.entity
auth/auth.controller.ts:39  ../audit/audit.service
auth/auth.controller.ts:40  ../audit/entities/audit-log.entity
auth/events/auth.events.ts:5  ../../audit/audit.service
auth/events/auth.events.ts:6  ../../audit/entities/audit-log.entity
auth/listeners/auth-audit.listener.ts:5  ../../audit/audit.service
auth/listeners/auth-audit.listener.ts:6  ../../audit/entities/audit-log.entity
auth/services/enterprise-sso.service.ts:17  ../../audit/audit.service
auth/services/enterprise-sso.service.ts:18  ../../audit/entities/audit-log.entity
auth/services/mfa-orchestrator.service.ts:14  ../../audit/audit.service
auth/services/mfa-orchestrator.service.ts:15  ../../audit/entities/audit-log.entity
auth/services/registration.service.ts:16  ../../localization/services/localization.service
auth/services/security-analysis.service.ts:8  ../../audit/audit.service
auth/services/session.service.ts:17  ../../audit/entities/audit-log.entity
auth/services/social-auth.service.ts:9  ../../audit/audit.service
auth/services/social-auth.service.ts:10  ../../audit/entities/audit-log.entity
auth/strategies/registration/profile-registration.strategy.ts:7  ../../../localization/services/localization.service
organizations/entities/organization.entity.ts:4  ../../localization/entities/fiscal-region.entity
organizations/organizations.service.ts:14  ../localization/localization-provisioning.port
payment/payment.controller.ts:12  ../audit/audit.service
payment/payment.controller.ts:13  ../audit/entities/audit-log.entity
saas/listeners/billing-notifications.listener.ts:10  ../../notifications/notifications.service
users/users.controller.ts:30  ../audit/audit.service
users/users.controller.ts:31  ../audit/entities/audit-log.entity
users/users.service.ts:32  ../audit/audit.service
```
**ventas → contabilidad** (28)

```text
compliance/returns/return-dataset.ts:20  ../../chart-of-accounts/entities/account.entity
compliance/returns/return-dataset.ts:21  ../../chart-of-accounts/enums/account-enums
compliance/returns/return-dataset.ts:22  ../../journal-entries/entities/journal-entry.entity
compliance/returns/return-dataset.ts:23  ../../accounting/entities/ledger.entity
compliance/returns/return-dataset.ts:24  ../../chart-of-accounts/account-balances.service
customers/customer-payments.controller.ts:26  ../accounting/guards/period-lock.guard
customers/customer-payments.service.ts:17  ../journal-entries/accounting-posting.port
customers/customer-payments.service.ts:21  ../journal-entries/journal-entry-numbering.service
customers/customer-payments.service.ts:23  ../journal-entries/entities/journal.entity
customers/customer-payments.service.ts:24  ../accounting/entities/ledger.entity
customers/customer-payments.service.ts:25  ../chart-of-accounts/entities/account.entity
customers/customer-payments.service.ts:27  ../chart-of-accounts/enums/account-enums
customers/customer-payments.service.ts:28  ../journal-entries/accounting-posting.port
customers/customer-payments.service.ts:32  ../journal-entries/dto/create-journal-entry.dto
customers/customer-payments.service.ts:43  ../chart-of-accounts/account-balances.service
customers/customer-payments.service.ts:45  ../journal-entries/ledger-narrative.service
invoices/invoices.controller.ts:31  ../accounting/guards/period-lock.guard
invoices/invoices.service.ts:67  ../accounting/provisioning/tenant-bookkeeping.provisioner
invoices/invoices.service.ts:134  ../chart-of-accounts/entities/account.entity
invoices/invoices.service.ts:135  ../journal-entries/entities/journal-entry.entity
invoices/services/invoice-posting.service.ts:4  ../../chart-of-accounts/entities/account.entity
invoices/services/invoice-posting.service.ts:5  ../../chart-of-accounts/enums/account-enums
invoices/services/invoice-posting.service.ts:6  ../../journal-entries/accounting-posting.port
invoices/services/invoice-posting.service.ts:10  ../../journal-entries/dto/create-journal-entry.dto
invoices/services/invoice-posting.service.ts:18  ../../journal-entries/ledger-narrative.service
invoices/services/invoice-posting.service.ts:20  ../../accounting/services/ledger-lookup.service
invoices/services/invoice-posting.service.ts:21  ../../journal-entries/services/journal-lookup.service
invoices/services/invoice-posting.service.ts:23  ../../accounting/entities/ledger.entity
```
**contabilidad → configuracion** (24)

```text
accounting/closing-checklist.service.ts:7  ../workflows/entities/approval-request.entity
accounting/ledgers.controller.ts:14  ../audit/audit-access.interceptor
accounting/ledgers.controller.ts:15  ../audit/audit-access.decorator
accounting/ledgers.controller.ts:16  ../audit/entities/audit-log.entity
accounting/period-closing.service.ts:34  ../audit/audit.service
accounting/period-closing.service.ts:35  ../audit/entities/audit-log.entity
accounting/year-end-close.service.ts:17  ../audit/audit.service
accounting/year-end-close.service.ts:18  ../audit/entities/audit-log.entity
chart-of-accounts/account-jobs.processor.ts:9  ../audit/audit.service
chart-of-accounts/account-jobs.processor.ts:10  ../audit/entities/audit-log.entity
chart-of-accounts/account-segments.service.ts:8  ../localization/fiscal/coa-builder
chart-of-accounts/chart-of-accounts.service.ts:24  ../audit/audit.service
chart-of-accounts/chart-of-accounts.service.ts:25  ../audit/entities/audit-log.entity
financial-reporting/financial-reporting.controller.ts:16  ../audit/audit-access.interceptor
financial-reporting/financial-reporting.controller.ts:17  ../audit/audit-access.decorator
financial-reporting/financial-reporting.controller.ts:18  ../audit/entities/audit-log.entity
journal-entries/auto-reversal.service.ts:13  ../audit/audit.service
journal-entries/auto-reversal.service.ts:14  ../audit/entities/audit-log.entity
journal-entries/journal-entries.service.ts:41  ../workflows/workflows.service
journal-entries/journal-entries.service.ts:42  ../workflows/entities/approval-policy.entity
journal-entries/journal-entries.service.ts:62  ../audit/audit.service
journal-entries/journal-entries.service.ts:63  ../audit/entities/audit-log.entity
journal-entries/journal-entry-approval.handler.ts:4  ../workflows/entities/approval-policy.entity
journal-entries/journal-entry-approval.handler.ts:9  ../workflows/approval-handler.registry
```
**reportes → contabilidad** (22)

```text
analytical-reporting/analytical-reporting.service.ts:6  ../dimensions/entities/dimension.entity
dashboard/dashboard-charts.service.ts:4  ../chart-of-accounts/enums/account-enums
dashboard/dashboard.service.ts:7  ../chart-of-accounts/chart-of-accounts.service
dashboard/dashboard.service.ts:9  ../chart-of-accounts/enums/account-enums
dashboard/dashboard.service.ts:19  ../accounting/entities/ledger.entity
dashboard/dashboard.service.ts:26  ../chart-of-accounts/account-balances.service
dashboard/dashboard.service.ts:28  ../financial-reporting/financial-reporting.service
datasheets/datasheets.module.ts:19  ../chart-of-accounts/entities/account.entity
datasheets/services/datasheet-variables.service.ts:17  ../../chart-of-accounts/entities/account.entity
datasheets/services/datasheet-variables.service.ts:21  ../../financial-reporting/financial-reporting.service
datasheets/services/datasheet-variables.service.ts:24  ../../accounting/fiscal-calendar.service
overview/overview.module.ts:9  ../accounting/entities/accounting-period.entity
overview/overview.service.ts:11  ../accounting/entities/accounting-period.entity
reports/dto/generate-report.dto.ts:3  ../../journal-entries/dto/general-ledger-report.dto
reports/dto/generate-report.dto.ts:4  ../../journal-entries/dto/journal-report.dto
reports/report-builder.service.ts:14  ../financial-reporting/financial-reporting.service
reports/report-builder.service.ts:15  ../chart-of-accounts/entities/account.entity
reports/reports.controller.ts:8  ../journal-entries/dto/general-ledger-report.dto
reports/reports.controller.ts:9  ../journal-entries/dto/journal-report.dto
reports/reports.service.ts:7  ../journal-entries/dto/general-ledger-report.dto
reports/reports.service.ts:8  ../journal-entries/dto/journal-report.dto
reports/reports.service.ts:18  ../accounting/ledgers.service
```
**compras → contabilidad** (18)

```text
accounts-payable/accounts-payable.controller.ts:30  ../accounting/guards/period-lock.guard
accounts-payable/accounts-payable.service.ts:13  ../journal-entries/accounting-posting.port
accounts-payable/accounts-payable.service.ts:20  ../journal-entries/ledger-narrative.service
accounts-payable/accounts-payable.service.ts:33  ../journal-entries/dto/create-journal-entry.dto
accounts-payable/accounts-payable.service.ts:36  ../journal-entries/entities/journal.entity
accounts-payable/accounts-payable.service.ts:37  ../accounting/entities/ledger.entity
accounts-payable/accounts-payable.service.ts:41  ../chart-of-accounts/enums/account-enums
accounts-payable/accounts-payable.service.ts:50  ../chart-of-accounts/account-balances.service
accounts-payable/entities/vendor-bill.entity.ts:16  ../../journal-entries/entities/journal-entry.entity
accounts-payable/payables-accounts.ts:2  ../chart-of-accounts/entities/account.entity
accounts-payable/payables-accounts.ts:3  ../chart-of-accounts/enums/account-enums
accounts-payable/vendor-debit-notes.controller.ts:16  ../accounting/guards/period-lock.guard
accounts-payable/vendor-debit-notes.service.ts:8  ../journal-entries/accounting-posting.port
accounts-payable/vendor-debit-notes.service.ts:10  ../journal-entries/dto/create-journal-entry.dto
accounts-payable/vendor-debit-notes.service.ts:18  ../journal-entries/ledger-narrative.service
accounts-payable/vendor-debit-notes.service.ts:19  ../accounting/services/ledger-lookup.service
accounts-payable/vendor-debit-notes.service.ts:20  ../journal-entries/services/journal-lookup.service
accounts-payable/vendor-payments.service.ts:8  ../journal-entries/accounting-posting.port
```
**configuracion → identidad** (18)

```text
audit/adjustments/audit-adjustments.controller.ts:22  ../../users/entities/user.entity/user.entity
audit/adjustments/audit-adjustments.service.ts:11  ../../users/entities/user.entity/user.entity
audit/audit.controller.ts:3  ../auth/guards/jwt/jwt.guard
audit/entities/proposed-adjustment-evidence.entity.ts:2  ../../users/entities/user.entity/user.entity
audit/entities/proposed-adjustment.entity.ts:4  ../../users/entities/user.entity/user.entity
extensions/entities/metering-record.entity.ts:10  ../../organizations/entities/organization.entity
extensions/entities/tenant-consent.entity.ts:13  ../../organizations/entities/organization.entity
localization/controllers/withholding-regimes.controller.ts:27  ../../organizations/entities/organization.entity
localization/fiscal/entities/tax-jurisdiction.entity.ts:12  ../../../organizations/entities/organization.entity
localization/fiscal/entities/tenant-withholding-regime.entity.ts:12  ../../../organizations/entities/organization.entity
localization/localization-provisioning.port.ts:2  ../organizations/entities/organization.entity
localization/services/localization.service.ts:8  ../../organizations/entities/organization.entity
notifications/entities/notification.entity.ts:1  ../../users/entities/user.entity/user.entity
notifications/notifications.controller.ts:7  ../users/entities/user.entity/user.entity
push-notifications/entities/push-subscription.entity.ts:1  ../../users/entities/user.entity/user.entity
taxes/entities/tax.entity.ts:2  ../../organizations/entities/organization.entity
taxes/taxes.controller.ts:7  ../users/entities/user.entity/user.entity
workflows/workflows.controller.ts:13  ../auth/guards/jwt/jwt.guard
```
**reportes → identidad** (16)

```text
dashboard/dashboard.controller.ts:4  ../users/entities/user.entity/user.entity
dashboard/dashboard.module.ts:13  ../organizations/entities/organization.entity
dashboard/dashboard.service.ts:22  ../organizations/entities/organization.entity
datasheets/controllers/datasheets.controller.ts:18  ../../users/entities/user.entity/user.entity
datasheets/datasheets.module.ts:20  ../organizations/entities/organization.entity
datasheets/datasheets.module.ts:21  ../organizations/entities/organization-settings.entity
datasheets/entities/datasheet-book.entity.ts:12  ../../users/entities/user.entity/user.entity
datasheets/entities/datasheet-book.entity.ts:13  ../../organizations/entities/organization.entity
datasheets/entities/datasheet-permission.entity.ts:10  ../../users/entities/user.entity/user.entity
datasheets/entities/datasheet-permission.entity.ts:11  ../../roles/entities/role.entity
datasheets/entities/datasheet-version.entity.ts:11  ../../users/entities/user.entity/user.entity
datasheets/services/datasheet-variables.service.ts:18  ../../organizations/entities/organization.entity
datasheets/services/datasheet-variables.service.ts:19  ../../organizations/entities/organization-settings.entity
datasheets/services/datasheets.service.ts:10  ../../users/entities/user.entity/user.entity
overview/overview.module.ts:6  ../users/entities/user.entity/user.entity
overview/overview.service.ts:5  ../users/entities/user.entity/user.entity
```
**reportes → ventas** (15)

```text
dashboard/dashboard-charts.service.ts:5  ../invoices/entities/invoice.entity
datasheets/datasheets.module.ts:12  ../invoices/entities/invoice.entity
datasheets/datasheets.module.ts:13  ../invoices/entities/invoice-line-item.entity
datasheets/datasheets.module.ts:15  ../customers/entities/customer.entity
datasheets/services/datasheet-import.service.ts:6  ../../invoices/entities/invoice.entity
datasheets/services/datasheet-import.service.ts:7  ../../customers/entities/customer.entity
datasheets/services/datasheet-variables.service.ts:8  ../../invoices/entities/invoice.entity
datasheets/services/datasheet-variables.service.ts:9  ../../invoices/entities/invoice-line-item.entity
overview/overview.module.ts:7  ../invoices/entities/invoice.entity
overview/overview.service.ts:6  ../invoices/entities/invoice.entity
reports/profitability.service.ts:4  ../invoices/entities/invoice-line-item.entity
reports/profitability.service.ts:5  ../invoices/entities/invoice.entity
reports/reports.module.ts:10  ../invoices/entities/invoice.entity
reports/reports.module.ts:11  ../invoices/entities/invoice-line-item.entity
reports/reports.service.ts:9  ../customers/customer-payments.service
```
**plataforma → identidad** (11)

```text
config/roles.config.ts:1  ../roles/enums/role.enum
currencies/exchange-rate-resolver.service.ts:20  ../organizations/services/org-settings.service
currencies/exchange-rate-resolver.testing.ts:3  ../organizations/services/org-settings.service
currencies/exchange-rate-resolver.testing.ts:4  ../organizations/entities/organization-settings.entity
currencies/exchange-rates.controller.ts:4  ../auth/guards/jwt/jwt.guard
i18n/locale.interceptor.ts:4  ../auth/dto/user-response.dto
mail/mail.service.ts:6  ../users/entities/user.entity/user.entity
shared/document-sequences/entities/document-sequence.entity.ts:1  ../../../organizations/entities/organization.entity
shared/idempotency/idempotency-record.entity.ts:10  ../../organizations/entities/organization.entity
shared/shared.module.ts:15  ../organizations/entities/organization.entity
shared/tenancy/tenant-country.resolver.ts:4  ../../organizations/entities/organization.entity
```
**ventas → configuracion** (10)

```text
compliance/compliance.controller.ts:25  ../audit/audit-access.interceptor
compliance/compliance.controller.ts:26  ../audit/audit-access.decorator
compliance/compliance.controller.ts:27  ../audit/entities/audit-log.entity
customers/customers.service.ts:13  ../localization/services/identity-document.service
invoices/invoices.module.ts:11  ../localization/fiscal/entities/tenant-withholding-regime.entity
invoices/invoices.module.ts:32  ../localization/fiscal/withholding.module
invoices/invoices.service.ts:112  ../taxes/entities/tax.entity
invoices/invoices.service.ts:113  ../localization/fiscal/tax-determination/tax-determination.service
invoices/invoices.service.ts:117  ../localization/fiscal/tax-determination/tax-determination.types
invoices/services/withholding-resolver.service.ts:6  ../../localization/fiscal/entities/tenant-withholding-regime.entity
```
**compras → identidad** (9)

```text
accounts-payable/accounts-payable.service.ts:21  ../organizations/entities/organization-settings.entity
accounts-payable/accounts-payable.service.ts:22  ../organizations/services/org-settings.service
accounts-payable/entities/payment-batch.entity.ts:12  ../../organizations/entities/organization.entity
accounts-payable/entities/vendor-bill.entity.ts:15  ../../organizations/entities/organization.entity
accounts-payable/vendor-debit-notes.service.ts:21  ../organizations/services/org-settings.service
suppliers/entities/supplier.entity.ts:1  ../../organizations/entities/organization.entity
suppliers/suppliers.controller.ts:20  ../users/entities/user.entity/user.entity
suppliers/suppliers.service.ts:8  ../saas/saas.service
suppliers/suppliers.service.ts:9  ../saas/enums/saas-resource.enum
```
**configuracion → contabilidad** (9)

```text
audit/adjustments/audit-adjustment-approval.handler.ts:9  ../../journal-entries/accounting-posting.port
audit/adjustments/audit-adjustments.service.ts:10  ../../journal-entries/adjustments.service
audit/adjustments/audit-adjustments.service.ts:16  ../../journal-entries/ledger-narrative.service
audit/entities/proposed-adjustment.entity.ts:2  ../../accounting/entities/fiscal-year.entity
audit/entities/proposed-adjustment.entity.ts:3  ../../journal-entries/entities/journal.entity
localization/entities/coa-template.entity.ts:2  ../../chart-of-accounts/dto/create-account.dto
localization/fiscal/coa-builder.ts:8  ../../chart-of-accounts/enums/account-enums
localization/services/localization.service.ts:9  ../../chart-of-accounts/chart-of-accounts.service
localization/services/localization.service.ts:36  ../../accounting/provisioning/tenant-bookkeeping.provisioner
```
**rrhh → configuracion** (9)

```text
hcm/entities/employee.entity.ts:3  ../../localization/entities/identity-document-type.entity
hcm/hcm.controller.ts:24  ../audit/audit-access.decorator
hcm/hcm.controller.ts:25  ../audit/audit-access.interceptor
hcm/hcm.controller.ts:26  ../audit/entities/audit-log.entity
hcm/hcm.service.ts:20  ../localization/services/identity-document.service
hcm/hcm.service.ts:21  ../localization/entities/identity-document-type.entity
payroll/payroll.controller.ts:26  ../audit/audit-access.decorator
payroll/payroll.controller.ts:27  ../audit/audit-access.interceptor
payroll/payroll.controller.ts:28  ../audit/entities/audit-log.entity
```
**finanzas → identidad** (7)

```text
budgets/entities/budget.entity.ts:2  ../../organizations/entities/organization.entity
reconciliation/entities/bank-statement.entity.ts:12  ../../organizations/entities/organization.entity
reconciliation/entities/reconciliation-match.entity.ts:11  ../../organizations/entities/organization.entity
reconciliation/entities/reconciliation-rule.entity.ts:11  ../../organizations/entities/organization.entity
treasury/entities/bank-account.entity.ts:11  ../../organizations/entities/organization.entity
treasury/entities/bank-transfer.entity.ts:10  ../../organizations/entities/organization.entity
treasury/treasury.service.ts:15  ../organizations/entities/organization-settings.entity
```
**inventario → contabilidad** (7)

```text
inventory/inventory-posting.service.ts:5  ../journal-entries/entities/journal.entity
inventory/inventory-posting.service.ts:7  ../journal-entries/services/journal-lookup.service
inventory/inventory-posting.service.ts:8  ../journal-entries/accounting-posting.port
inventory/inventory-posting.service.ts:9  ../journal-entries/dto/create-journal-entry.dto
inventory/inventory-posting.service.ts:10  ../journal-entries/entities/journal-entry.entity
inventory/inventory-posting.service.ts:11  ../journal-entries/accounting-posting.port
inventory/inventory-posting.service.ts:14  ../journal-entries/ledger-narrative.service
```
**compras → configuracion** (6)

```text
accounts-payable/accounts-payable.module.ts:41  ../localization/fiscal/withholding.module
accounts-payable/accounts-payable.service.ts:34  ../workflows/workflows.service
accounts-payable/accounts-payable.service.ts:35  ../workflows/entities/approval-policy.entity
accounts-payable/vendor-bill-approval.handler.ts:4  ../workflows/entities/approval-policy.entity
accounts-payable/vendor-bill-approval.handler.ts:9  ../workflows/approval-handler.registry
suppliers/suppliers.service.ts:11  ../localization/services/identity-document.service
```
**ventas → inventario** (6)

```text
invoices/entities/invoice-line-item.entity.ts:3  ../../inventory/entities/product.entity
invoices/invoices.service.ts:48  ../inventory/inventory.service
invoices/invoices.service.ts:49  ../inventory/entities/product.entity
pos/till-stock.service.ts:3  ../inventory/inventory.service
price-lists/entities/price-list-item.entity.ts:2  ../../inventory/entities/product.entity
sales/entities/quote-line.entity.ts:4  ../../inventory/entities/product.entity
```
**rrhh → contabilidad** (6)

```text
payroll/services/payroll-accounting.service.ts:3  ../../journal-entries/accounting-posting.port
payroll/services/payroll-accounting.service.ts:4  ../../journal-entries/dto/create-journal-entry.dto
payroll/services/payroll-accounting.service.ts:5  ../../journal-entries/entities/journal-entry.entity
payroll/services/payroll-accounting.service.ts:10  ../../journal-entries/ledger-narrative.service
payroll/services/payroll-accounting.service.ts:11  ../../accounting/services/ledger-lookup.service
payroll/services/payroll-accounting.service.ts:12  ../../journal-entries/services/journal-lookup.service
```
**reportes → compras** (5)

```text
datasheets/datasheets.module.ts:16  ../accounts-payable/entities/vendor-bill.entity
datasheets/services/datasheet-import.service.ts:8  ../../accounts-payable/entities/vendor-bill.entity
datasheets/services/datasheet-variables.service.ts:14  ../../accounts-payable/entities/vendor-bill.entity
overview/overview.module.ts:8  ../accounts-payable/entities/vendor-bill.entity
overview/overview.service.ts:7  ../accounts-payable/entities/vendor-bill.entity
```
**reportes → inventario** (4)

```text
dashboard/dashboard.service.ts:8  ../inventory/inventory.service
datasheets/datasheets.module.ts:14  ../inventory/entities/product.entity
datasheets/services/datasheet-import.service.ts:5  ../../inventory/entities/product.entity
datasheets/services/datasheet-variables.service.ts:10  ../../inventory/entities/product.entity
```
**reportes → finanzas** (3)

```text
datasheets/datasheets.module.ts:18  ../budgets/entities/budget.entity
datasheets/services/datasheet-variables.service.ts:16  ../../budgets/entities/budget.entity
datasheets/services/datasheet-variables.service.ts:22  ../../treasury/treasury.service
```
**inventario → identidad** (3)

```text
inventory/entities/product.entity.ts:2  ../../organizations/entities/organization.entity
inventory/inventory-posting.service.ts:4  ../organizations/entities/organization-settings.entity
inventory/inventory-posting.service.ts:6  ../organizations/services/org-settings.service
```
**identidad → contabilidad** (3)

```text
organizations/entities/organization-subsidiary.entity.ts:5  ../../chart-of-accounts/entities/account.entity
organizations/organizations.service.ts:6  ../accounting/handlers/organization-provisioning.handler
organizations/organizations.service.ts:11  ../chart-of-accounts/account-segments.service
```
**compras → finanzas** (2)

```text
accounts-payable/accounts-payable.service.ts:40  ../treasury/entities/bank-account.entity
accounts-payable/entities/payment-batch.entity.ts:13  ../../treasury/entities/bank-account.entity
```
**ventas → finanzas** (2)

```text
customers/customer-payments.service.ts:26  ../treasury/entities/bank-account.entity
customers/entities/customer-payment.entity.ts:16  ../../treasury/entities/bank-account.entity
```
**reportes → rrhh** (2)

```text
datasheets/datasheets.module.ts:17  ../hcm/entities/employee.entity
datasheets/services/datasheet-variables.service.ts:15  ../../hcm/entities/employee.entity
```
**reportes → configuracion** (2)

```text
overview/overview.module.ts:5  ../audit/entities/audit-log.entity
overview/overview.service.ts:4  ../audit/entities/audit-log.entity
```
**rrhh → identidad** (2)

```text
payroll/services/payroll-accounting.service.ts:13  ../../organizations/services/org-settings.service
payroll/services/payroll-accounting.service.ts:14  ../../organizations/entities/organization-settings.entity
```
**compras → inventario** (2)

```text
procurement/entities/purchase-order-line.entity.ts:4  ../../inventory/entities/product.entity
procurement/entities/purchase-requisition-line.entity.ts:5  ../../inventory/entities/product.entity
```
**compras → ventas** (1)

```text
accounts-payable/accounts-payable.service.ts:19  ../invoices/services/withholding-resolver.service
```
**configuracion → ventas** (1)

```text
localization/fiscal/withholding.module.ts:2  ../../invoices/services/withholding-resolver.service
```
### private-import:spec (232)

**finanzas → contabilidad** (35)

```text
budgets/budgets.spec.ts:6  ../accounting/entities/ledger.entity
budgets/budgets.spec.ts:7  ../journal-entries/entities/journal.entity
budgets/budgets.spec.ts:8  ../chart-of-accounts/entities/account.entity
budgets/budgets.spec.ts:13  ../chart-of-accounts/enums/account-enums
budgets/budgets.spec.ts:14  ../accounting/entities/accounting-period.entity
budgets/budgets.spec.ts:15  ../journal-entries/entities/journal-entry.entity
budgets/budgets.spec.ts:16  ../journal-entries/entities/journal-entry-attachment.entity
budgets/budgets.spec.ts:17  ../journal-entries/entities/journal-entry-line.entity
budgets/budgets.spec.ts:18  ../journal-entries/journal-entries.service
budgets/budgets.spec.ts:19  ../journal-entries/journal-entry-numbering.service
budgets/budgets.spec.ts:20  ../journal-entries/dto/create-journal-entry.dto
reconciliation/reconciliation.spec.ts:2  ../journal-entries/services/journal-query.service
reconciliation/reconciliation.spec.ts:7  ../accounting/entities/ledger.entity
reconciliation/reconciliation.spec.ts:8  ../journal-entries/entities/journal.entity
reconciliation/reconciliation.spec.ts:9  ../chart-of-accounts/entities/account.entity
reconciliation/reconciliation.spec.ts:15  ../chart-of-accounts/enums/account-enums
reconciliation/reconciliation.spec.ts:19  ../accounting/entities/accounting-period.entity
reconciliation/reconciliation.spec.ts:20  ../journal-entries/entities/journal-entry.entity
reconciliation/reconciliation.spec.ts:21  ../journal-entries/entities/journal-entry-attachment.entity
reconciliation/reconciliation.spec.ts:22  ../journal-entries/entities/journal-entry-line.entity
reconciliation/reconciliation.spec.ts:23  ../journal-entries/journal-entries.service
reconciliation/reconciliation.spec.ts:24  ../journal-entries/journal-entry-numbering.service
reconciliation/reconciliation.spec.ts:27  ../chart-of-accounts/account-balances.service
treasury/treasury.spec.ts:7  ../accounting/entities/ledger.entity
treasury/treasury.spec.ts:8  ../journal-entries/entities/journal.entity
treasury/treasury.spec.ts:9  ../chart-of-accounts/entities/account.entity
treasury/treasury.spec.ts:16  ../chart-of-accounts/enums/account-enums
treasury/treasury.spec.ts:20  ../accounting/entities/accounting-period.entity
treasury/treasury.spec.ts:21  ../journal-entries/entities/journal-entry.entity
treasury/treasury.spec.ts:22  ../journal-entries/entities/journal-entry-attachment.entity
treasury/treasury.spec.ts:23  ../journal-entries/journal-entries.service
treasury/treasury.spec.ts:24  ../journal-entries/journal-entry-numbering.service
treasury/treasury.spec.ts:27  ../chart-of-accounts/account-balances.service
treasury/treasury.spec.ts:30  ../accounting/fiscal-calendar.service
treasury/treasury.spec.ts:31  ../accounting/entities/fiscal-year.entity
```
**contabilidad → identidad** (27)

```text
accounting/fiscal-calendar.spec.ts:2  ../organizations/entities/organization.entity
accounting/general-ledger.spec.ts:6  ../organizations/entities/organization.entity
accounting/general-ledger.spec.ts:7  ../organizations/entities/organization-settings.entity
accounting/ledger-integrity.spec.ts:2  ../organizations/services/org-settings.service
accounting/ledger-integrity.spec.ts:3  ../organizations/entities/organization-settings.entity
accounting/ledger-integrity.spec.ts:7  ../organizations/entities/organization.entity
accounting/period-close.spec.ts:2  ../organizations/services/org-settings.service
accounting/period-close.spec.ts:5  ../organizations/entities/organization-settings.entity
accounting/period-close.spec.ts:7  ../organizations/entities/organization.entity
accounting/provisioning/tenant-bookkeeping.provisioner.spec.ts:2  ../../organizations/entities/organization.entity
consolidation/consolidation.spec.ts:2  ../organizations/services/org-settings.service
consolidation/consolidation.spec.ts:3  ../organizations/entities/organization-settings.entity
consolidation/consolidation.spec.ts:5  ../organizations/entities/organization.entity
consolidation/consolidation.spec.ts:6  ../organizations/entities/organization-subsidiary.entity
financial-reporting/cash-flow-statement.spec.ts:2  ../organizations/services/org-settings.service
financial-reporting/cash-flow-statement.spec.ts:3  ../organizations/entities/organization-settings.entity
financial-reporting/cash-flow-statement.spec.ts:7  ../organizations/entities/organization.entity
fixed-assets/fixed-asset-register.spec.ts:16  ../organizations/services/org-settings.service
fixed-assets/fixed-asset-register.spec.ts:17  ../organizations/entities/organization-settings.entity
journal-entries/audit-adjustment.spec.ts:5  ../organizations/entities/organization.entity
journal-entries/audit-adjustment.spec.ts:6  ../organizations/entities/organization-settings.entity
journal-entries/journal-entry-import.spec.ts:5  ../organizations/entities/organization.entity
journal-entries/journal-entry-import.spec.ts:6  ../organizations/entities/organization-settings.entity
journal-entries/line-currency.spec.ts:5  ../organizations/entities/organization.entity
journal-entries/line-currency.spec.ts:6  ../organizations/entities/organization-settings.entity
journal-entries/recurring-entries.spec.ts:6  ../organizations/entities/organization.entity
journal-entries/recurring-entries.spec.ts:7  ../organizations/entities/organization-settings.entity
```
**ventas → contabilidad** (23)

```text
compliance/returns/mx-electronic-accounting.integration.spec.ts:7  ../../accounting/entities/ledger.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:8  ../../journal-entries/entities/journal.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:9  ../../chart-of-accounts/entities/account.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:15  ../../chart-of-accounts/enums/account-enums
compliance/returns/mx-electronic-accounting.integration.spec.ts:19  ../../accounting/entities/accounting-period.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:20  ../../journal-entries/entities/journal-entry.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:21  ../../journal-entries/entities/journal-entry-attachment.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:22  ../../journal-entries/journal-entries.service
compliance/returns/mx-electronic-accounting.integration.spec.ts:23  ../../journal-entries/journal-entry-numbering.service
compliance/returns/mx-electronic-accounting.integration.spec.ts:26  ../../chart-of-accounts/account-balances.service
compliance/returns/mx-electronic-accounting.integration.spec.ts:27  ../../journal-entries/dto/create-journal-entry.dto
customers/customer-payments.spec.ts:5  ../accounting/entities/ledger.entity
customers/customer-payments.spec.ts:6  ../journal-entries/entities/journal.entity
customers/customer-payments.spec.ts:7  ../journal-entries/dto/create-journal-entry.dto
customers/customer-payments.spec.ts:8  ../chart-of-accounts/entities/account.entity
customers/customer-payments.spec.ts:16  ../chart-of-accounts/enums/account-enums
customers/customer-payments.spec.ts:20  ../accounting/entities/accounting-period.entity
customers/customer-payments.spec.ts:21  ../journal-entries/entities/journal-entry.entity
customers/customer-payments.spec.ts:22  ../journal-entries/entities/journal-entry-attachment.entity
customers/customer-payments.spec.ts:23  ../journal-entries/journal-entries.service
customers/customer-payments.spec.ts:24  ../journal-entries/journal-entry-numbering.service
customers/customer-payments.spec.ts:27  ../chart-of-accounts/account-balances.service
customers/customer-payments.spec.ts:42  ../journal-entries/ledger-narrative.service
```
**contabilidad → configuracion** (22)

```text
accounting/general-ledger.spec.ts:24  ../audit/audit.service
accounting/general-ledger.spec.ts:25  ../audit/entities/audit-log.entity
accounting/ledger-integrity.spec.ts:29  ../audit/audit.service
accounting/ledger-integrity.spec.ts:30  ../audit/entities/audit-log.entity
accounting/period-close.spec.ts:29  ../audit/audit.service
accounting/period-close.spec.ts:30  ../audit/entities/audit-log.entity
chart-of-accounts/account-segments.service.spec.ts:3  ../localization/fiscal/coa-builder
chart-of-accounts/chart-of-accounts.segments.spec.ts:9  ../audit/audit.service
consolidation/consolidation.spec.ts:21  ../audit/audit.service
consolidation/consolidation.spec.ts:22  ../audit/entities/audit-log.entity
financial-reporting/cash-flow-statement.spec.ts:25  ../audit/audit.service
financial-reporting/cash-flow-statement.spec.ts:26  ../audit/entities/audit-log.entity
fixed-assets/fixed-asset-register.spec.ts:29  ../audit/audit.service
fixed-assets/fixed-asset-register.spec.ts:30  ../audit/entities/audit-log.entity
journal-entries/audit-adjustment.spec.ts:26  ../audit/audit.service
journal-entries/audit-adjustment.spec.ts:27  ../audit/entities/audit-log.entity
journal-entries/journal-entry-import.spec.ts:26  ../audit/audit.service
journal-entries/journal-entry-import.spec.ts:27  ../audit/entities/audit-log.entity
journal-entries/line-currency.spec.ts:16  ../audit/audit.service
journal-entries/line-currency.spec.ts:17  ../audit/entities/audit-log.entity
journal-entries/recurring-entries.spec.ts:30  ../audit/audit.service
journal-entries/recurring-entries.spec.ts:31  ../audit/entities/audit-log.entity
```
**configuracion → contabilidad** (20)

```text
audit/adjustments/audit-adjustments.spec.ts:7  ../../accounting/entities/ledger.entity
audit/adjustments/audit-adjustments.spec.ts:8  ../../journal-entries/entities/journal.entity
audit/adjustments/audit-adjustments.spec.ts:9  ../../chart-of-accounts/entities/account.entity
audit/adjustments/audit-adjustments.spec.ts:15  ../../chart-of-accounts/enums/account-enums
audit/adjustments/audit-adjustments.spec.ts:16  ../../accounting/entities/accounting-period.entity
audit/adjustments/audit-adjustments.spec.ts:17  ../../accounting/entities/fiscal-year.entity
audit/adjustments/audit-adjustments.spec.ts:21  ../../journal-entries/entities/journal-entry.entity
audit/adjustments/audit-adjustments.spec.ts:22  ../../journal-entries/entities/journal-entry-attachment.entity
audit/adjustments/audit-adjustments.spec.ts:23  ../../journal-entries/journal-entries.service
audit/adjustments/audit-adjustments.spec.ts:24  ../../journal-entries/journal-entry-numbering.service
audit/adjustments/audit-adjustments.spec.ts:25  ../../journal-entries/adjustments.service
audit/financial-audit.spec.ts:5  ../chart-of-accounts/entities/account.entity
audit/financial-audit.spec.ts:11  ../chart-of-accounts/enums/account-enums
localization/fiscal/fiscal-coverage.spec.ts:14  ../../chart-of-accounts/enums/account-enums
workflows/approval-flow.spec.ts:9  ../journal-entries/entities/journal-entry.entity
workflows/approval-flow.spec.ts:10  ../journal-entries/entities/journal-entry-attachment.entity
workflows/approval-flow.spec.ts:11  ../journal-entries/journal-entries.service
workflows/approval-flow.spec.ts:12  ../journal-entries/journal-entry-approval.handler
workflows/approval-flow.spec.ts:13  ../journal-entries/journal-entry-numbering.service
workflows/approval-flow.spec.ts:18  ../chart-of-accounts/account-balances.service
```
**ventas → identidad** (14)

```text
compliance/returns/mx-electronic-accounting.integration.spec.ts:5  ../../organizations/entities/organization.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:6  ../../organizations/entities/organization-settings.entity
customers/customer-payments.spec.ts:3  ../organizations/entities/organization.entity
customers/customer-payments.spec.ts:4  ../organizations/entities/organization-settings.entity
einvoicing/regimes/ar/afip.spec.ts:9  ../../../organizations/entities/organization.entity
einvoicing/regimes/br/nfe.spec.ts:3  ../../../organizations/entities/organization.entity
einvoicing/regimes/cl/sii.spec.ts:3  ../../../organizations/entities/organization.entity
einvoicing/regimes/co/dian.spec.ts:4  ../../../organizations/entities/organization.entity
einvoicing/regimes/ec/sri.spec.ts:3  ../../../organizations/entities/organization.entity
einvoicing/regimes/mx/cfdi.spec.ts:5  ../../../organizations/entities/organization.entity
einvoicing/regimes/pe/sunat.spec.ts:3  ../../../organizations/entities/organization.entity
einvoicing/regimes/regime-adapters.spec.ts:5  ../../organizations/entities/organization.entity
invoices/withholding-resolver.spec.ts:2  ../organizations/entities/organization.entity
invoices/withholding-resolver.spec.ts:4  ../organizations/entities/organization-settings.entity
```
**inventario → contabilidad** (13)

```text
inventory/inventory-posting.spec.ts:2  ../accounting/period-gate.source
inventory/inventory-posting.spec.ts:5  ../journal-entries/services/journal-lookup.service
inventory/inventory-posting.spec.ts:9  ../accounting/entities/ledger.entity
inventory/inventory-posting.spec.ts:10  ../journal-entries/entities/journal.entity
inventory/inventory-posting.spec.ts:11  ../chart-of-accounts/entities/account.entity
inventory/inventory-posting.spec.ts:17  ../chart-of-accounts/enums/account-enums
inventory/inventory-posting.spec.ts:21  ../accounting/entities/accounting-period.entity
inventory/inventory-posting.spec.ts:22  ../journal-entries/entities/journal-entry.entity
inventory/inventory-posting.spec.ts:23  ../journal-entries/entities/journal-entry-attachment.entity
inventory/inventory-posting.spec.ts:24  ../journal-entries/journal-entries.service
inventory/inventory-posting.spec.ts:25  ../journal-entries/journal-entry-numbering.service
inventory/inventory-posting.spec.ts:28  ../chart-of-accounts/account-balances.service
inventory/inventory-posting.spec.ts:38  ../journal-entries/ledger-narrative.service
```
**compras → contabilidad** (11)

```text
accounts-payable/accounts-payable.spec.ts:7  ../accounting/entities/ledger.entity
accounts-payable/accounts-payable.spec.ts:8  ../journal-entries/entities/journal.entity
accounts-payable/accounts-payable.spec.ts:9  ../chart-of-accounts/entities/account.entity
accounts-payable/accounts-payable.spec.ts:17  ../chart-of-accounts/enums/account-enums
accounts-payable/accounts-payable.spec.ts:21  ../accounting/entities/accounting-period.entity
accounts-payable/accounts-payable.spec.ts:22  ../journal-entries/entities/journal-entry.entity
accounts-payable/accounts-payable.spec.ts:23  ../journal-entries/entities/journal-entry-attachment.entity
accounts-payable/accounts-payable.spec.ts:24  ../journal-entries/journal-entries.service
accounts-payable/accounts-payable.spec.ts:25  ../journal-entries/journal-entry-numbering.service
accounts-payable/accounts-payable.spec.ts:28  ../chart-of-accounts/account-balances.service
accounts-payable/accounts-payable.spec.ts:40  ../journal-entries/ledger-narrative.service
```
**configuracion → identidad** (7)

```text
audit/adjustments/audit-adjustments.spec.ts:5  ../../organizations/entities/organization.entity
audit/adjustments/audit-adjustments.spec.ts:6  ../../organizations/entities/organization-settings.entity
audit/adjustments/audit-adjustments.spec.ts:29  ../../users/entities/user.entity/user.entity
audit/financial-audit.spec.ts:2  ../organizations/entities/organization.entity
audit/financial-audit.spec.ts:3  ../organizations/entities/organization-settings.entity
documents/documents.spec.ts:3  ../organizations/entities/organization.entity
localization/fiscal/tax-determination/tax-determination.spec.ts:2  ../../../organizations/entities/organization.entity
```
**reportes → ventas** (7)

```text
dashboard/dashboard-charts.spec.ts:3  ../customers/entities/customer.entity
dashboard/dashboard-charts.spec.ts:4  ../invoices/entities/invoice.entity
overview/overview.spec.ts:5  ../invoices/entities/invoice.entity
overview/overview.spec.ts:11  ../customers/entities/customer.entity
reports/profitability.spec.ts:4  ../customers/entities/customer.entity
reports/profitability.spec.ts:6  ../invoices/entities/invoice.entity
reports/profitability.spec.ts:7  ../invoices/entities/invoice-line-item.entity
```
**finanzas → configuracion** (6)

```text
budgets/budgets.spec.ts:21  ../audit/audit.service
budgets/budgets.spec.ts:22  ../audit/entities/audit-log.entity
reconciliation/reconciliation.spec.ts:25  ../audit/audit.service
reconciliation/reconciliation.spec.ts:26  ../audit/entities/audit-log.entity
treasury/treasury.spec.ts:25  ../audit/audit.service
treasury/treasury.spec.ts:26  ../audit/entities/audit-log.entity
```
**compras → identidad** (5)

```text
accounts-payable/accounts-payable.spec.ts:2  ../organizations/services/org-settings.service
accounts-payable/accounts-payable.spec.ts:5  ../organizations/entities/organization.entity
accounts-payable/accounts-payable.spec.ts:6  ../organizations/entities/organization-settings.entity
procurement/procurement.spec.ts:2  ../organizations/entities/organization.entity
procurement/rfqs-agreements.spec.ts:2  ../organizations/entities/organization.entity
```
**finanzas → identidad** (5)

```text
budgets/budgets.spec.ts:4  ../organizations/entities/organization.entity
budgets/budgets.spec.ts:5  ../organizations/entities/organization-settings.entity
reconciliation/reconciliation.spec.ts:6  ../organizations/entities/organization.entity
treasury/treasury.spec.ts:5  ../organizations/entities/organization.entity
treasury/treasury.spec.ts:6  ../organizations/entities/organization-settings.entity
```
**ventas → configuracion** (5)

```text
compliance/returns/mx-electronic-accounting.integration.spec.ts:24  ../../audit/audit.service
compliance/returns/mx-electronic-accounting.integration.spec.ts:25  ../../audit/entities/audit-log.entity
customers/customer-payments.spec.ts:25  ../audit/audit.service
customers/customer-payments.spec.ts:26  ../audit/entities/audit-log.entity
invoices/withholding-resolver.spec.ts:5  ../localization/fiscal/entities/tenant-withholding-regime.entity
```
**reportes → identidad** (5)

```text
dashboard/dashboard-charts.spec.ts:2  ../organizations/entities/organization.entity
overview/overview.spec.ts:2  ../organizations/entities/organization.entity
overview/overview.spec.ts:4  ../users/entities/user.entity/user.entity
reports/profitability.spec.ts:2  ../organizations/entities/organization.entity
reports/profitability.spec.ts:3  ../organizations/entities/organization-settings.entity
```
**identidad → configuracion** (4)

```text
auth/auth.service.spec.ts:15  ../audit/audit.service
auth/services/registration.service.spec.ts:21  ../../localization/services/localization.service
auth/strategies/registration/registration-strategy.spec.ts:5  ../../../localization/services/localization.service
users/users.service.spec.ts:20  ../audit/audit.service
```
**reportes → contabilidad** (4)

```text
dashboard/dashboard-charts.spec.ts:9  ../accounting/entities/accounting-period.entity
overview/overview.spec.ts:10  ../accounting/entities/accounting-period.entity
reports/report-parameters.spec.ts:10  ../journal-entries/dto/general-ledger-report.dto
reports/report-parameters.spec.ts:11  ../journal-entries/dto/journal-report.dto
```
**inventario → identidad** (3)

```text
inventory/inventory-posting.spec.ts:4  ../organizations/services/org-settings.service
inventory/inventory-posting.spec.ts:7  ../organizations/entities/organization.entity
inventory/inventory-posting.spec.ts:8  ../organizations/entities/organization-settings.entity
```
**compras → configuracion** (2)

```text
accounts-payable/accounts-payable.spec.ts:26  ../audit/audit.service
accounts-payable/accounts-payable.spec.ts:27  ../audit/entities/audit-log.entity
```
**configuracion → finanzas** (2)

```text
audit/financial-audit.spec.ts:4  ../treasury/entities/bank-account.entity
audit/financial-audit.spec.ts:12  ../budgets/entities/budget.entity
```
**reportes → inventario** (2)

```text
dashboard/dashboard-charts.spec.ts:5  ../inventory/entities/product.entity
reports/profitability.spec.ts:5  ../inventory/entities/product.entity
```
**inventario → configuracion** (2)

```text
inventory/inventory-posting.spec.ts:26  ../audit/audit.service
inventory/inventory-posting.spec.ts:27  ../audit/entities/audit-log.entity
```
**reportes → compras** (2)

```text
overview/overview.spec.ts:6  ../accounts-payable/entities/vendor-bill.entity
overview/overview.spec.ts:12  ../suppliers/entities/supplier.entity
```
**compras → finanzas** (1)

```text
accounts-payable/accounts-payable.spec.ts:37  ../treasury/entities/bank-account.entity
```
**compras → ventas** (1)

```text
accounts-payable/accounts-payable.spec.ts:38  ../invoices/services/withholding-resolver.service
```
**ventas → finanzas** (1)

```text
customers/customer-payments.spec.ts:41  ../treasury/entities/bank-account.entity
```
**plataforma → ventas** (1)

```text
i18n/validation-messages.spec.ts:17  ../pos/dto/open-shift.dto
```
**plataforma → identidad** (1)

```text
i18n/validation-messages.spec.ts:18  ../auth/dto/register-user.dto
```
**reportes → configuracion** (1)

```text
overview/overview.spec.ts:3  ../audit/entities/audit-log.entity
```
### forbidden-dependency (199)

**ventas → contabilidad** (35)

```text
compliance/compliance.module.ts:13  ../chart-of-accounts/chart-of-accounts.module
compliance/returns/return-dataset.ts:20  ../../chart-of-accounts/entities/account.entity
compliance/returns/return-dataset.ts:21  ../../chart-of-accounts/enums/account-enums
compliance/returns/return-dataset.ts:22  ../../journal-entries/entities/journal-entry.entity
compliance/returns/return-dataset.ts:23  ../../accounting/entities/ledger.entity
compliance/returns/return-dataset.ts:24  ../../chart-of-accounts/account-balances.service
customers/customer-payments.controller.ts:26  ../accounting/guards/period-lock.guard
customers/customer-payments.service.ts:17  ../journal-entries/accounting-posting.port
customers/customer-payments.service.ts:21  ../journal-entries/journal-entry-numbering.service
customers/customer-payments.service.ts:23  ../journal-entries/entities/journal.entity
customers/customer-payments.service.ts:24  ../accounting/entities/ledger.entity
customers/customer-payments.service.ts:25  ../chart-of-accounts/entities/account.entity
customers/customer-payments.service.ts:27  ../chart-of-accounts/enums/account-enums
customers/customer-payments.service.ts:28  ../journal-entries/accounting-posting.port
customers/customer-payments.service.ts:32  ../journal-entries/dto/create-journal-entry.dto
customers/customer-payments.service.ts:43  ../chart-of-accounts/account-balances.service
customers/customer-payments.service.ts:45  ../journal-entries/ledger-narrative.service
customers/customers.module.ts:16  ../journal-entries/journal-entries.module
customers/customers.module.ts:23  ../chart-of-accounts/chart-of-accounts.module
customers/customers.module.ts:26  ../accounting/period-lock.module
invoices/invoices.controller.ts:31  ../accounting/guards/period-lock.guard
invoices/invoices.module.ts:26  ../accounting/accounting.module
invoices/invoices.module.ts:27  ../accounting/period-lock.module
invoices/invoices.module.ts:31  ../journal-entries/journal-entries.module
invoices/invoices.service.ts:67  ../accounting/provisioning/tenant-bookkeeping.provisioner
invoices/invoices.service.ts:134  ../chart-of-accounts/entities/account.entity
invoices/invoices.service.ts:135  ../journal-entries/entities/journal-entry.entity
invoices/services/invoice-posting.service.ts:4  ../../chart-of-accounts/entities/account.entity
invoices/services/invoice-posting.service.ts:5  ../../chart-of-accounts/enums/account-enums
invoices/services/invoice-posting.service.ts:6  ../../journal-entries/accounting-posting.port
invoices/services/invoice-posting.service.ts:10  ../../journal-entries/dto/create-journal-entry.dto
invoices/services/invoice-posting.service.ts:18  ../../journal-entries/ledger-narrative.service
invoices/services/invoice-posting.service.ts:20  ../../accounting/services/ledger-lookup.service
invoices/services/invoice-posting.service.ts:21  ../../journal-entries/services/journal-lookup.service
invoices/services/invoice-posting.service.ts:23  ../../accounting/entities/ledger.entity
```
**identidad → configuracion** (34)

```text
auth/auth-mfa.controller.ts:43  ../audit/audit.service
auth/auth-mfa.controller.ts:44  ../audit/entities/audit-log.entity
auth/auth-session.controller.ts:22  ../audit/audit.service
auth/auth-session.controller.ts:23  ../audit/entities/audit-log.entity
auth/auth.controller.ts:39  ../audit/audit.service
auth/auth.controller.ts:40  ../audit/entities/audit-log.entity
auth/auth.module.ts:62  ../localization/localization.module
auth/auth.module.ts:63  ../audit/audit.module
auth/events/auth.events.ts:5  ../../audit/audit.service
auth/events/auth.events.ts:6  ../../audit/entities/audit-log.entity
auth/listeners/auth-audit.listener.ts:5  ../../audit/audit.service
auth/listeners/auth-audit.listener.ts:6  ../../audit/entities/audit-log.entity
auth/services/enterprise-sso.service.ts:17  ../../audit/audit.service
auth/services/enterprise-sso.service.ts:18  ../../audit/entities/audit-log.entity
auth/services/mfa-orchestrator.service.ts:14  ../../audit/audit.service
auth/services/mfa-orchestrator.service.ts:15  ../../audit/entities/audit-log.entity
auth/services/registration.service.ts:16  ../../localization/services/localization.service
auth/services/security-analysis.service.ts:8  ../../audit/audit.service
auth/services/session.service.ts:17  ../../audit/entities/audit-log.entity
auth/services/social-auth.service.ts:9  ../../audit/audit.service
auth/services/social-auth.service.ts:10  ../../audit/entities/audit-log.entity
auth/strategies/registration/profile-registration.strategy.ts:7  ../../../localization/services/localization.service
organizations/entities/organization.entity.ts:4  ../../localization/entities/fiscal-region.entity
organizations/organizations.module.ts:18  ../localization/localization-provisioning.module
organizations/organizations.service.ts:14  ../localization/localization-provisioning.port
payment/payment.controller.ts:12  ../audit/audit.service
payment/payment.controller.ts:13  ../audit/entities/audit-log.entity
payment/payment.module.ts:15  ../audit/audit.module
saas/listeners/billing-notifications.listener.ts:10  ../../notifications/notifications.service
saas/saas.module.ts:14  ../notifications/notifications.module
users/users.controller.ts:30  ../audit/audit.service
users/users.controller.ts:31  ../audit/entities/audit-log.entity
users/users.module.ts:20  ../audit/audit.module
users/users.service.ts:32  ../audit/audit.service
```
**reportes → contabilidad** (27)

```text
analytical-reporting/analytical-reporting.service.ts:6  ../dimensions/entities/dimension.entity
dashboard/dashboard-charts.service.ts:4  ../chart-of-accounts/enums/account-enums
dashboard/dashboard.module.ts:7  ../chart-of-accounts/chart-of-accounts.module
dashboard/dashboard.module.ts:11  ../financial-reporting/financial-reporting.module
dashboard/dashboard.service.ts:7  ../chart-of-accounts/chart-of-accounts.service
dashboard/dashboard.service.ts:9  ../chart-of-accounts/enums/account-enums
dashboard/dashboard.service.ts:19  ../accounting/entities/ledger.entity
dashboard/dashboard.service.ts:26  ../chart-of-accounts/account-balances.service
dashboard/dashboard.service.ts:28  ../financial-reporting/financial-reporting.service
datasheets/datasheets.module.ts:19  ../chart-of-accounts/entities/account.entity
datasheets/datasheets.module.ts:22  ../financial-reporting/financial-reporting.module
datasheets/datasheets.module.ts:26  ../accounting/accounting.module
datasheets/services/datasheet-variables.service.ts:17  ../../chart-of-accounts/entities/account.entity
datasheets/services/datasheet-variables.service.ts:21  ../../financial-reporting/financial-reporting.service
datasheets/services/datasheet-variables.service.ts:24  ../../accounting/fiscal-calendar.service
overview/overview.module.ts:9  ../accounting/entities/accounting-period.entity
overview/overview.service.ts:11  ../accounting/entities/accounting-period.entity
reports/dto/generate-report.dto.ts:3  ../../journal-entries/dto/general-ledger-report.dto
reports/dto/generate-report.dto.ts:4  ../../journal-entries/dto/journal-report.dto
reports/report-builder.service.ts:14  ../financial-reporting/financial-reporting.service
reports/report-builder.service.ts:15  ../chart-of-accounts/entities/account.entity
reports/reports.controller.ts:8  ../journal-entries/dto/general-ledger-report.dto
reports/reports.controller.ts:9  ../journal-entries/dto/journal-report.dto
reports/reports.module.ts:7  ../accounting/accounting.module
reports/reports.service.ts:7  ../journal-entries/dto/general-ledger-report.dto
reports/reports.service.ts:8  ../journal-entries/dto/journal-report.dto
reports/reports.service.ts:18  ../accounting/ledgers.service
```
**compras → contabilidad** (23)

```text
accounts-payable/accounts-payable.controller.ts:30  ../accounting/guards/period-lock.guard
accounts-payable/accounts-payable.module.ts:26  ../journal-entries/journal-entries.module
accounts-payable/accounts-payable.module.ts:32  ../accounting/period-lock.module
accounts-payable/accounts-payable.module.ts:33  ../accounting/accounting.module
accounts-payable/accounts-payable.module.ts:38  ../chart-of-accounts/chart-of-accounts.module
accounts-payable/accounts-payable.service.ts:13  ../journal-entries/accounting-posting.port
accounts-payable/accounts-payable.service.ts:20  ../journal-entries/ledger-narrative.service
accounts-payable/accounts-payable.service.ts:33  ../journal-entries/dto/create-journal-entry.dto
accounts-payable/accounts-payable.service.ts:36  ../journal-entries/entities/journal.entity
accounts-payable/accounts-payable.service.ts:37  ../accounting/entities/ledger.entity
accounts-payable/accounts-payable.service.ts:41  ../chart-of-accounts/enums/account-enums
accounts-payable/accounts-payable.service.ts:50  ../chart-of-accounts/account-balances.service
accounts-payable/entities/vendor-bill.entity.ts:16  ../../journal-entries/entities/journal-entry.entity
accounts-payable/payables-accounts.ts:2  ../chart-of-accounts/entities/account.entity
accounts-payable/payables-accounts.ts:3  ../chart-of-accounts/enums/account-enums
accounts-payable/vendor-debit-notes.controller.ts:16  ../accounting/guards/period-lock.guard
accounts-payable/vendor-debit-notes.service.ts:8  ../journal-entries/accounting-posting.port
accounts-payable/vendor-debit-notes.service.ts:10  ../journal-entries/dto/create-journal-entry.dto
accounts-payable/vendor-debit-notes.service.ts:18  ../journal-entries/ledger-narrative.service
accounts-payable/vendor-debit-notes.service.ts:19  ../accounting/services/ledger-lookup.service
accounts-payable/vendor-debit-notes.service.ts:20  ../journal-entries/services/journal-lookup.service
accounts-payable/vendor-payments.service.ts:8  ../journal-entries/accounting-posting.port
procurement/procurement.module.ts:29  ../journal-entries/journal-entries.module
```
**reportes → ventas** (17)

```text
dashboard/dashboard-charts.service.ts:5  ../invoices/entities/invoice.entity
datasheets/datasheets.module.ts:12  ../invoices/entities/invoice.entity
datasheets/datasheets.module.ts:13  ../invoices/entities/invoice-line-item.entity
datasheets/datasheets.module.ts:15  ../customers/entities/customer.entity
datasheets/services/datasheet-import.service.ts:6  ../../invoices/entities/invoice.entity
datasheets/services/datasheet-import.service.ts:7  ../../customers/entities/customer.entity
datasheets/services/datasheet-variables.service.ts:8  ../../invoices/entities/invoice.entity
datasheets/services/datasheet-variables.service.ts:9  ../../invoices/entities/invoice-line-item.entity
overview/overview.module.ts:7  ../invoices/entities/invoice.entity
overview/overview.service.ts:6  ../invoices/entities/invoice.entity
reports/profitability.service.ts:4  ../invoices/entities/invoice-line-item.entity
reports/profitability.service.ts:5  ../invoices/entities/invoice.entity
reports/reports.module.ts:6  ../invoices/invoices.module
reports/reports.module.ts:8  ../customers/customers.module
reports/reports.module.ts:10  ../invoices/entities/invoice.entity
reports/reports.module.ts:11  ../invoices/entities/invoice-line-item.entity
reports/reports.service.ts:9  ../customers/customer-payments.service
```
**configuracion → contabilidad** (12)

```text
audit/adjustments/audit-adjustment-approval.handler.ts:9  ../../journal-entries/accounting-posting.port
audit/adjustments/audit-adjustments.module.ts:10  ../../journal-entries/journal-entries.module
audit/adjustments/audit-adjustments.service.ts:10  ../../journal-entries/adjustments.service
audit/adjustments/audit-adjustments.service.ts:16  ../../journal-entries/ledger-narrative.service
audit/entities/proposed-adjustment.entity.ts:2  ../../accounting/entities/fiscal-year.entity
audit/entities/proposed-adjustment.entity.ts:3  ../../journal-entries/entities/journal.entity
localization/entities/coa-template.entity.ts:2  ../../chart-of-accounts/dto/create-account.dto
localization/fiscal/coa-builder.ts:8  ../../chart-of-accounts/enums/account-enums
localization/localization-provisioning.module.ts:18  ../chart-of-accounts/chart-of-accounts.module
localization/localization-provisioning.module.ts:22  ../accounting/accounting.module
localization/services/localization.service.ts:9  ../../chart-of-accounts/chart-of-accounts.service
localization/services/localization.service.ts:36  ../../accounting/provisioning/tenant-bookkeeping.provisioner
```
**plataforma → identidad** (11)

```text
config/roles.config.ts:1  ../roles/enums/role.enum
currencies/exchange-rate-resolver.service.ts:20  ../organizations/services/org-settings.service
currencies/exchange-rate-resolver.testing.ts:3  ../organizations/services/org-settings.service
currencies/exchange-rate-resolver.testing.ts:4  ../organizations/entities/organization-settings.entity
currencies/exchange-rates.controller.ts:4  ../auth/guards/jwt/jwt.guard
i18n/locale.interceptor.ts:4  ../auth/dto/user-response.dto
mail/mail.service.ts:6  ../users/entities/user.entity/user.entity
shared/document-sequences/entities/document-sequence.entity.ts:1  ../../../organizations/entities/organization.entity
shared/idempotency/idempotency-record.entity.ts:10  ../../organizations/entities/organization.entity
shared/shared.module.ts:15  ../organizations/entities/organization.entity
shared/tenancy/tenant-country.resolver.ts:4  ../../organizations/entities/organization.entity
```
**inventario → contabilidad** (8)

```text
inventory/inventory-posting.service.ts:5  ../journal-entries/entities/journal.entity
inventory/inventory-posting.service.ts:7  ../journal-entries/services/journal-lookup.service
inventory/inventory-posting.service.ts:8  ../journal-entries/accounting-posting.port
inventory/inventory-posting.service.ts:9  ../journal-entries/dto/create-journal-entry.dto
inventory/inventory-posting.service.ts:10  ../journal-entries/entities/journal-entry.entity
inventory/inventory-posting.service.ts:11  ../journal-entries/accounting-posting.port
inventory/inventory-posting.service.ts:14  ../journal-entries/ledger-narrative.service
inventory/inventory.module.ts:26  ../journal-entries/journal-entries.module
```
**rrhh → contabilidad** (8)

```text
payroll/payroll.module.ts:5  ../journal-entries/journal-entries.module
payroll/payroll.module.ts:6  ../accounting/accounting.module
payroll/services/payroll-accounting.service.ts:3  ../../journal-entries/accounting-posting.port
payroll/services/payroll-accounting.service.ts:4  ../../journal-entries/dto/create-journal-entry.dto
payroll/services/payroll-accounting.service.ts:5  ../../journal-entries/entities/journal-entry.entity
payroll/services/payroll-accounting.service.ts:10  ../../journal-entries/ledger-narrative.service
payroll/services/payroll-accounting.service.ts:11  ../../accounting/services/ledger-lookup.service
payroll/services/payroll-accounting.service.ts:12  ../../journal-entries/services/journal-lookup.service
```
**reportes → inventario** (5)

```text
dashboard/dashboard.module.ts:8  ../inventory/inventory.module
dashboard/dashboard.service.ts:8  ../inventory/inventory.service
datasheets/datasheets.module.ts:14  ../inventory/entities/product.entity
datasheets/services/datasheet-import.service.ts:5  ../../inventory/entities/product.entity
datasheets/services/datasheet-variables.service.ts:10  ../../inventory/entities/product.entity
```
**reportes → compras** (5)

```text
datasheets/datasheets.module.ts:16  ../accounts-payable/entities/vendor-bill.entity
datasheets/services/datasheet-import.service.ts:8  ../../accounts-payable/entities/vendor-bill.entity
datasheets/services/datasheet-variables.service.ts:14  ../../accounts-payable/entities/vendor-bill.entity
overview/overview.module.ts:8  ../accounts-payable/entities/vendor-bill.entity
overview/overview.service.ts:7  ../accounts-payable/entities/vendor-bill.entity
```
**reportes → finanzas** (4)

```text
datasheets/datasheets.module.ts:18  ../budgets/entities/budget.entity
datasheets/datasheets.module.ts:23  ../treasury/treasury.module
datasheets/services/datasheet-variables.service.ts:16  ../../budgets/entities/budget.entity
datasheets/services/datasheet-variables.service.ts:22  ../../treasury/treasury.service
```
**identidad → contabilidad** (4)

```text
organizations/entities/organization-subsidiary.entity.ts:5  ../../chart-of-accounts/entities/account.entity
organizations/organizations.module.ts:17  ../chart-of-accounts/chart-of-accounts.module
organizations/organizations.service.ts:6  ../accounting/handlers/organization-provisioning.handler
organizations/organizations.service.ts:11  ../chart-of-accounts/account-segments.service
```
**configuracion → ventas** (3)

```text
localization/fiscal/withholding.module.ts:2  ../../invoices/services/withholding-resolver.service
localization/localization-provisioning.module.ts:23  ../einvoicing/einvoicing.module
localization/localization.module.ts:14  ../einvoicing/einvoicing.module
```
**reportes → rrhh** (2)

```text
datasheets/datasheets.module.ts:17  ../hcm/entities/employee.entity
datasheets/services/datasheet-variables.service.ts:15  ../../hcm/entities/employee.entity
```
**compras → ventas** (1)

```text
accounts-payable/accounts-payable.service.ts:19  ../invoices/services/withholding-resolver.service
```
### forbidden-dependency:spec (91)

**ventas → contabilidad** (23)

```text
compliance/returns/mx-electronic-accounting.integration.spec.ts:7  ../../accounting/entities/ledger.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:8  ../../journal-entries/entities/journal.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:9  ../../chart-of-accounts/entities/account.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:15  ../../chart-of-accounts/enums/account-enums
compliance/returns/mx-electronic-accounting.integration.spec.ts:19  ../../accounting/entities/accounting-period.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:20  ../../journal-entries/entities/journal-entry.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:21  ../../journal-entries/entities/journal-entry-attachment.entity
compliance/returns/mx-electronic-accounting.integration.spec.ts:22  ../../journal-entries/journal-entries.service
compliance/returns/mx-electronic-accounting.integration.spec.ts:23  ../../journal-entries/journal-entry-numbering.service
compliance/returns/mx-electronic-accounting.integration.spec.ts:26  ../../chart-of-accounts/account-balances.service
compliance/returns/mx-electronic-accounting.integration.spec.ts:27  ../../journal-entries/dto/create-journal-entry.dto
customers/customer-payments.spec.ts:5  ../accounting/entities/ledger.entity
customers/customer-payments.spec.ts:6  ../journal-entries/entities/journal.entity
customers/customer-payments.spec.ts:7  ../journal-entries/dto/create-journal-entry.dto
customers/customer-payments.spec.ts:8  ../chart-of-accounts/entities/account.entity
customers/customer-payments.spec.ts:16  ../chart-of-accounts/enums/account-enums
customers/customer-payments.spec.ts:20  ../accounting/entities/accounting-period.entity
customers/customer-payments.spec.ts:21  ../journal-entries/entities/journal-entry.entity
customers/customer-payments.spec.ts:22  ../journal-entries/entities/journal-entry-attachment.entity
customers/customer-payments.spec.ts:23  ../journal-entries/journal-entries.service
customers/customer-payments.spec.ts:24  ../journal-entries/journal-entry-numbering.service
customers/customer-payments.spec.ts:27  ../chart-of-accounts/account-balances.service
customers/customer-payments.spec.ts:42  ../journal-entries/ledger-narrative.service
```
**configuracion → contabilidad** (20)

```text
audit/adjustments/audit-adjustments.spec.ts:7  ../../accounting/entities/ledger.entity
audit/adjustments/audit-adjustments.spec.ts:8  ../../journal-entries/entities/journal.entity
audit/adjustments/audit-adjustments.spec.ts:9  ../../chart-of-accounts/entities/account.entity
audit/adjustments/audit-adjustments.spec.ts:15  ../../chart-of-accounts/enums/account-enums
audit/adjustments/audit-adjustments.spec.ts:16  ../../accounting/entities/accounting-period.entity
audit/adjustments/audit-adjustments.spec.ts:17  ../../accounting/entities/fiscal-year.entity
audit/adjustments/audit-adjustments.spec.ts:21  ../../journal-entries/entities/journal-entry.entity
audit/adjustments/audit-adjustments.spec.ts:22  ../../journal-entries/entities/journal-entry-attachment.entity
audit/adjustments/audit-adjustments.spec.ts:23  ../../journal-entries/journal-entries.service
audit/adjustments/audit-adjustments.spec.ts:24  ../../journal-entries/journal-entry-numbering.service
audit/adjustments/audit-adjustments.spec.ts:25  ../../journal-entries/adjustments.service
audit/financial-audit.spec.ts:5  ../chart-of-accounts/entities/account.entity
audit/financial-audit.spec.ts:11  ../chart-of-accounts/enums/account-enums
localization/fiscal/fiscal-coverage.spec.ts:14  ../../chart-of-accounts/enums/account-enums
workflows/approval-flow.spec.ts:9  ../journal-entries/entities/journal-entry.entity
workflows/approval-flow.spec.ts:10  ../journal-entries/entities/journal-entry-attachment.entity
workflows/approval-flow.spec.ts:11  ../journal-entries/journal-entries.service
workflows/approval-flow.spec.ts:12  ../journal-entries/journal-entry-approval.handler
workflows/approval-flow.spec.ts:13  ../journal-entries/journal-entry-numbering.service
workflows/approval-flow.spec.ts:18  ../chart-of-accounts/account-balances.service
```
**inventario → contabilidad** (13)

```text
inventory/inventory-posting.spec.ts:2  ../accounting/period-gate.source
inventory/inventory-posting.spec.ts:5  ../journal-entries/services/journal-lookup.service
inventory/inventory-posting.spec.ts:9  ../accounting/entities/ledger.entity
inventory/inventory-posting.spec.ts:10  ../journal-entries/entities/journal.entity
inventory/inventory-posting.spec.ts:11  ../chart-of-accounts/entities/account.entity
inventory/inventory-posting.spec.ts:17  ../chart-of-accounts/enums/account-enums
inventory/inventory-posting.spec.ts:21  ../accounting/entities/accounting-period.entity
inventory/inventory-posting.spec.ts:22  ../journal-entries/entities/journal-entry.entity
inventory/inventory-posting.spec.ts:23  ../journal-entries/entities/journal-entry-attachment.entity
inventory/inventory-posting.spec.ts:24  ../journal-entries/journal-entries.service
inventory/inventory-posting.spec.ts:25  ../journal-entries/journal-entry-numbering.service
inventory/inventory-posting.spec.ts:28  ../chart-of-accounts/account-balances.service
inventory/inventory-posting.spec.ts:38  ../journal-entries/ledger-narrative.service
```
**compras → contabilidad** (11)

```text
accounts-payable/accounts-payable.spec.ts:7  ../accounting/entities/ledger.entity
accounts-payable/accounts-payable.spec.ts:8  ../journal-entries/entities/journal.entity
accounts-payable/accounts-payable.spec.ts:9  ../chart-of-accounts/entities/account.entity
accounts-payable/accounts-payable.spec.ts:17  ../chart-of-accounts/enums/account-enums
accounts-payable/accounts-payable.spec.ts:21  ../accounting/entities/accounting-period.entity
accounts-payable/accounts-payable.spec.ts:22  ../journal-entries/entities/journal-entry.entity
accounts-payable/accounts-payable.spec.ts:23  ../journal-entries/entities/journal-entry-attachment.entity
accounts-payable/accounts-payable.spec.ts:24  ../journal-entries/journal-entries.service
accounts-payable/accounts-payable.spec.ts:25  ../journal-entries/journal-entry-numbering.service
accounts-payable/accounts-payable.spec.ts:28  ../chart-of-accounts/account-balances.service
accounts-payable/accounts-payable.spec.ts:40  ../journal-entries/ledger-narrative.service
```
**reportes → ventas** (7)

```text
dashboard/dashboard-charts.spec.ts:3  ../customers/entities/customer.entity
dashboard/dashboard-charts.spec.ts:4  ../invoices/entities/invoice.entity
overview/overview.spec.ts:5  ../invoices/entities/invoice.entity
overview/overview.spec.ts:11  ../customers/entities/customer.entity
reports/profitability.spec.ts:4  ../customers/entities/customer.entity
reports/profitability.spec.ts:6  ../invoices/entities/invoice.entity
reports/profitability.spec.ts:7  ../invoices/entities/invoice-line-item.entity
```
**identidad → configuracion** (4)

```text
auth/auth.service.spec.ts:15  ../audit/audit.service
auth/services/registration.service.spec.ts:21  ../../localization/services/localization.service
auth/strategies/registration/registration-strategy.spec.ts:5  ../../../localization/services/localization.service
users/users.service.spec.ts:20  ../audit/audit.service
```
**reportes → contabilidad** (4)

```text
dashboard/dashboard-charts.spec.ts:9  ../accounting/entities/accounting-period.entity
overview/overview.spec.ts:10  ../accounting/entities/accounting-period.entity
reports/report-parameters.spec.ts:10  ../journal-entries/dto/general-ledger-report.dto
reports/report-parameters.spec.ts:11  ../journal-entries/dto/journal-report.dto
```
**configuracion → finanzas** (2)

```text
audit/financial-audit.spec.ts:4  ../treasury/entities/bank-account.entity
audit/financial-audit.spec.ts:12  ../budgets/entities/budget.entity
```
**reportes → inventario** (2)

```text
dashboard/dashboard-charts.spec.ts:5  ../inventory/entities/product.entity
reports/profitability.spec.ts:5  ../inventory/entities/product.entity
```
**reportes → compras** (2)

```text
overview/overview.spec.ts:6  ../accounts-payable/entities/vendor-bill.entity
overview/overview.spec.ts:12  ../suppliers/entities/supplier.entity
```
**compras → ventas** (1)

```text
accounts-payable/accounts-payable.spec.ts:38  ../invoices/services/withholding-resolver.service
```
**plataforma → ventas** (1)

```text
i18n/validation-messages.spec.ts:17  ../pos/dto/open-shift.dto
```
**plataforma → identidad** (1)

```text
i18n/validation-messages.spec.ts:18  ../auth/dto/register-user.dto
```
### module-cycle (5)

**contabilidad → identidad** (1)

```text
(grafo):0  contabilidad <-> identidad
```
**configuracion → contabilidad** (1)

```text
(grafo):0  configuracion <-> contabilidad
```
**configuracion → identidad** (1)

```text
(grafo):0  configuracion <-> identidad
```
**identidad → plataforma** (1)

```text
(grafo):0  identidad <-> plataforma
```
**configuracion → ventas** (1)

```text
(grafo):0  configuracion <-> ventas
```
### foreign-entity-registration (15)

**finanzas → contabilidad** (2)

```text
budgets/budgets.module.ts:14  JournalEntryLine (journal-entries)
budgets/budgets.module.ts:14  Ledger (accounting)
```
**contabilidad → identidad** (2)

```text
consolidation/consolidation.module.ts:26  OrganizationSubsidiary (organizations)
consolidation/consolidation.module.ts:26  OrganizationSettings (organizations)
```
**reportes → compras** (2)

```text
datasheets/datasheets.module.ts:38  VendorBill (accounts-payable)
overview/overview.module.ts:14  VendorBill (accounts-payable)
```
**ventas → identidad** (2)

```text
einvoicing/einvoicing.module.ts:86  OrganizationSettings (organizations)
sales/sales.module.ts:29  OrganizationSettings (organizations)
```
**compras → plataforma** (1)

```text
accounts-payable/accounts-payable.module.ts:51  ExchangeRate (currencies)
```
**reportes → inventario** (1)

```text
datasheets/datasheets.module.ts:38  Product (inventory)
```
**reportes → finanzas** (1)

```text
datasheets/datasheets.module.ts:38  Budget (budgets)
```
**reportes → identidad** (1)

```text
datasheets/datasheets.module.ts:38  OrganizationSettings (organizations)
```
**ventas → configuracion** (1)

```text
invoices/invoices.module.ts:42  TenantWithholdingRegime (localization)
```
**reportes → configuracion** (1)

```text
overview/overview.module.ts:14  AuditLog (audit)
```
**reportes → contabilidad** (1)

```text
overview/overview.module.ts:14  AccountingPeriod (accounting)
```
### cross-module-transaction (96)

**ventas → contabilidad** (16)

```text
compliance/returns/return-dataset.ts:496  balances.trialBalance(…, manager)
customers/customer-payments.service.ts:434  narrative.describeAll(…, manager)
customers/customer-payments.service.ts:533  posting.createWithManager(…, manager)
customers/customer-payments.service.ts:537  narrative.describe(…, manager)
customers/customer-payments.service.ts:646  posting.createSystemReversal(…, manager)
customers/customer-payments.service.ts:923  numbering.allocateForScope(…, manager)
invoices/invoices.service.ts:971  bookkeeping.invoicingGaps(…, manager)
invoices/invoices.service.ts:2694  bookkeeping.invoicingGaps(…, manager)
invoices/services/invoice-posting.service.ts:320  posting.createWithManager(…, manager)
invoices/services/invoice-posting.service.ts:366  narrative.describeAll(…, manager)
invoices/services/invoice-posting.service.ts:380  narrative.describe(…, manager)
invoices/services/invoice-posting.service.ts:392  posting.createWithManager(…, manager)
invoices/services/invoice-posting.service.ts:479  narrative.describe(…, manager)
invoices/services/invoice-posting.service.ts:489  narrative.describe(…, manager)
invoices/services/invoice-posting.service.ts:514  ledgerLookup.findDefault(…, manager)
invoices/services/invoice-posting.service.ts:522  journalLookup.findByCode(…, manager)
```
**compras → contabilidad** (12)

```text
accounts-payable/accounts-payable.service.ts:961  narrative.describeAll(…, manager)
accounts-payable/accounts-payable.service.ts:986  narrative.describe(…, manager)
accounts-payable/accounts-payable.service.ts:1109  journalEntriesService.createWithManager(…, manager)
accounts-payable/accounts-payable.service.ts:1745  narrative.describeAll(…, manager)
accounts-payable/accounts-payable.service.ts:1804  journalEntriesService.createWithManager(…, manager)
accounts-payable/accounts-payable.service.ts:2144  journalEntriesService.createSystemReversal(…, manager)
accounts-payable/vendor-debit-notes.service.ts:155  ledgerLookup.requireDefault(…, manager)
accounts-payable/vendor-debit-notes.service.ts:156  journalLookup.requireByCode(…, manager)
accounts-payable/vendor-debit-notes.service.ts:190  narrative.describeAll(…, manager)
accounts-payable/vendor-debit-notes.service.ts:213  journalEntriesService.createWithManager(…, manager)
accounts-payable/vendor-debit-notes.service.ts:372  journalEntriesService.createSystemReversal(…, manager)
accounts-payable/vendor-payments.service.ts:175  posting.createSystemReversal(…, manager)
```
**finanzas → contabilidad** (11)

```text
reconciliation/reconciliation.service.ts:1006  journalQuery.unmarkLinesReconciled(…, manager)
reconciliation/reconciliation.service.ts:1026  posting.createSystemReversal(…, manager)
reconciliation/reconciliation.service.ts:1466  journalQuery.getEntryLinesForMatching(…, manager)
reconciliation/reconciliation.service.ts:1494  journalQuery.getValuationsForLines(…, manager)
reconciliation/reconciliation.service.ts:1562  journalQuery.markLinesReconciled(…, manager)
reconciliation/reconciliation.service.ts:1615  journalQuery.getOutstandingLedgerLines(…, manager)
reconciliation/reconciliation.service.ts:1764  narrative.describeAll(…, manager)
reconciliation/reconciliation.service.ts:1772  posting.createWithManager(…, manager)
treasury/treasury.service.ts:351  narrative.describeAll(…, manager)
treasury/treasury.service.ts:359  posting.createWithManager(…, manager)
treasury/treasury.service.ts:715  posting.createWithManager(…, manager)
```
**compras → inventario** (9)

```text
accounts-payable/accounts-payable.service.ts:1018  goodsReceipt.absorbReceivedCostDifference(…, manager)
accounts-payable/accounts-payable.service.ts:1138  goodsReceipt.receiveGoods(…, manager)
accounts-payable/accounts-payable.service.ts:2102  goodsReceipt.returnGoods(…, manager)
accounts-payable/accounts-payable.service.ts:2130  goodsReceipt.absorbReceivedCostDifference(…, manager)
procurement/goods-receipts.service.ts:283  inventory.returnGoods(…, manager)
procurement/goods-receipts.service.ts:372  inventory.returnGoods(…, manager)
procurement/landed-costs.service.ts:82  inventory.absorbReceivedCostDifference(…, manager)
procurement/landed-costs.service.ts:147  inventory.absorbReceivedCostDifference(…, manager)
procurement/purchase-orders.service.ts:523  inventory.receiveGoods(…, manager)
```
**contabilidad → configuracion** (8)

```text
accounting/period-closing.service.ts:289  auditTrailService.recordWithManager(…, manager)
accounting/period-closing.service.ts:426  auditTrailService.recordWithManager(…, manager)
accounting/period-closing.service.ts:518  auditTrailService.recordWithManager(…, manager)
accounting/year-end-close.service.ts:216  auditTrailService.recordWithManager(…, manager)
accounting/year-end-close.service.ts:327  auditTrailService.recordWithManager(…, manager)
journal-entries/journal-entries.service.ts:155  workflowsService.startApprovalProcess(…, manager)
journal-entries/journal-entries.service.ts:774  auditTrail.recordWithManager(…, manager)
journal-entries/journal-entries.service.ts:1128  workflowsService.startApprovalProcess(…, manager)
```
**rrhh → contabilidad** (8)

```text
payroll/services/payroll-accounting.service.ts:67  ledgerLookup.requireDefault(…, manager)
payroll/services/payroll-accounting.service.ts:77  journalLookup.requireByCode(…, manager)
payroll/services/payroll-accounting.service.ts:120  narrative.describeAll(…, manager)
payroll/services/payroll-accounting.service.ts:152  posting.createWithManager(…, manager)
payroll/services/payroll-accounting.service.ts:191  ledgerLookup.requireDefault(…, manager)
payroll/services/payroll-accounting.service.ts:192  journalLookup.requireByCode(…, manager)
payroll/services/payroll-accounting.service.ts:201  narrative.describeAll(…, manager)
payroll/services/payroll-accounting.service.ts:217  posting.createWithManager(…, manager)
```
**ventas → inventario** (5)

```text
invoices/invoices.service.ts:1579  inventoryService.increaseStock(…, manager)
invoices/invoices.service.ts:1600  inventoryService.decreaseStock(…, manager)
invoices/invoices.service.ts:1928  inventoryService.increaseStock(…, manager)
pos/till-stock.service.ts:25  inventory.decreaseStock(…, manager)
pos/till-stock.service.ts:36  inventory.increaseStock(…, manager)
```
**ventas → identidad** (4)

```text
customers/customers.service.ts:140  saasService.enforceLimit(…, manager)
invoices/invoices.service.ts:556  saasService.enforceLimit(…, manager)
invoices/invoices.service.ts:2062  orgSettings.getForOrg(…, manager)
invoices/services/invoice-posting.service.ts:500  orgSettings.getForOrg(…, manager)
```
**ventas → plataforma** (4)

```text
invoices/invoices.service.ts:1109  documentSequencesService.getNextNumber(…, manager)
invoices/invoices.service.ts:1830  documentSequencesService.getNextNumber(…, manager)
invoices/invoices.service.ts:2065  documentSequencesService.getNextNumber(…, manager)
sales/services/quotes.service.ts:89  documentSequencesService.getNextNumber(…, manager)
```
**configuracion → contabilidad** (3)

```text
audit/adjustments/audit-adjustments.service.ts:231  journalAdjustmentsService.createAuditAdjustment(…, manager)
localization/services/localization.service.ts:486  bookkeeping.provision(…, manager)
localization/services/localization.service.ts:582  coaService.create(…, manager)
```
**inventario → contabilidad** (3)

```text
inventory/inventory-posting.service.ts:419  posting.createWithManager(…, manager)
inventory/inventory-posting.service.ts:433  journalLookup.requireByCode(…, manager)
inventory/inventory-posting.service.ts:443  narrative.describeAll(…, manager)
```
**compras → identidad** (2)

```text
accounts-payable/vendor-debit-notes.service.ts:133  orgSettings.getForOrg(…, manager)
suppliers/suppliers.service.ts:113  saasService.enforceLimit(…, manager)
```
**identidad → configuracion** (2)

```text
auth/strategies/registration/profile-registration.strategy.ts:60  localizationService.applyFiscalPackage(…, manager)
organizations/organizations.service.ts:400  localizationService.applyFiscalPackage(…, manager)
```
**plataforma → identidad** (2)

```text
currencies/exchange-rate-resolver.service.ts:247  orgSettings.getForOrg(…, manager)
currencies/exchange-rate-resolver.service.ts:322  orgSettings.getForOrg(…, manager)
```
**contabilidad → identidad** (2)

```text
fixed-assets/depreciation.service.ts:671  orgSettings.getForOrg(…, em)
journal-entries/journal-entries.service.ts:147  saasService.enforceLimit(…, manager)
```
**rrhh → identidad** (2)

```text
payroll/services/payroll-accounting.service.ts:66  orgSettings.getForOrg(…, manager)
payroll/services/payroll-accounting.service.ts:190  orgSettings.getForOrg(…, manager)
```
**compras → ventas** (1)

```text
accounts-payable/accounts-payable.service.ts:633  withholding.resolveForPurchase(…, manager)
```
**compras → configuracion** (1)

```text
accounts-payable/accounts-payable.service.ts:867  workflowsService.startApprovalProcess(…, manager)
```
**inventario → identidad** (1)

```text
inventory/inventory-posting.service.ts:432  orgSettings.requireForOrg(…, manager)
```
### forward-ref (29)

**identidad → AuthModule** (4)

```text
organizations/organizations.module.ts:54  AuthModule
payment/payment.module.ts:25  AuthModule
roles/roles.module.ts:14  AuthModule
users/users.module.ts:35  AuthModule
```
**contabilidad → JournalEntriesModule** (3)

```text
chart-of-accounts/chart-of-accounts.module.ts:37  JournalEntriesModule
fixed-assets/depreciation.module.ts:39  JournalEntriesModule
fixed-assets/fixed-assets.module.ts:48  JournalEntriesModule
```
**contabilidad → AuthModule** (2)

```text
accounting/accounting.module.ts:67  AuthModule
fixed-assets/depreciation.module.ts:40  AuthModule
```
**identidad → UsersModule** (2)

```text
auth/auth.module.ts:93  UsersModule
organizations/organizations.module.ts:55  UsersModule
```
**contabilidad → AuditModule** (2)

```text
chart-of-accounts/chart-of-accounts.module.ts:33  AuditModule
journal-entries/journal-entries.module.ts:76  AuditModule
```
**identidad → AuditModule** (2)

```text
payment/payment.module.ts:26  AuditModule
users/users.module.ts:36  AuditModule
```
**identidad → PaymentModule** (1)

```text
auth/auth.module.ts:136  PaymentModule
```
**reportes → FinancialReportingModule** (1)

```text
datasheets/datasheets.module.ts:54  FinancialReportingModule
```
**reportes → TreasuryModule** (1)

```text
datasheets/datasheets.module.ts:55  TreasuryModule
```
**reportes → CurrenciesModule** (1)

```text
datasheets/datasheets.module.ts:56  CurrenciesModule
```
**reportes → AccountingModule** (1)

```text
datasheets/datasheets.module.ts:58  AccountingModule
```
**contabilidad → ChartOfAccountsModule** (1)

```text
journal-entries/journal-entries.module.ts:70  ChartOfAccountsModule
```
**contabilidad → WorkflowsModule** (1)

```text
journal-entries/journal-entries.module.ts:75  WorkflowsModule
```
**configuracion → ChartOfAccountsModule** (1)

```text
localization/localization-provisioning.module.ts:58  ChartOfAccountsModule
```
**rrhh → AuthModule** (1)

```text
payroll/payroll.module.ts:53  AuthModule
```
**rrhh → JournalEntriesModule** (1)

```text
payroll/payroll.module.ts:54  JournalEntriesModule
```
**rrhh → AccountingModule** (1)

```text
payroll/payroll.module.ts:55  AccountingModule
```
**configuracion → AuthModule** (1)

```text
taxes/taxes.module.ts:12  AuthModule
```
**identidad → OrganizationsModule** (1)

```text
users/users.module.ts:37  OrganizationsModule
```
**configuracion → AuditModule** (1)

```text
workflows/workflows.module.ts:23  AuditModule
```
