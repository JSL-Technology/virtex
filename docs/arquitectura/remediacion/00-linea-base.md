# Remediación AUDIT-001…016 — línea base

Registro del estado del sistema **antes** de la remediación de la auditoría de parches y workarounds
(12-12-2026). Cada fase de la remediación compara sus resultados con esta tabla.

## Punto de partida

| Elemento | Valor |
|---|---|
| Rama | `ccr-a3e4154a-chxead` |
| Commit auditado | `2f77a288bb388123467110d1fd82dc9bba7c014b` (igual en `origin`) |
| Cambios sin commit | ninguno |
| TypeORM | 0.3.31, fijado `~0.3.31` |
| PostgreSQL de pruebas | 16.15 (`virtex_test`, 242 migraciones, última `DomainOwnedSettings1790140600000`) |

## Comportamiento reproducido

Los tres experimentos se ejecutan con el parche real (`git show 46540038^:apps/backend/api/src/app/shared/tenancy/tenant-repository.patch.ts`, retirado en la Fase 4)
sobre una base desechable (`audit_probe`). Fase 1 los convierte en pruebas permanentes.

| Experimento | Resultado de la línea base | Hallazgo |
|---|---|---|
| Runner propio dentro de un contexto de empresa: `Repository.insert` (1), `EntityManager.insert` (2), `withRepository().insert` (3) y `ROLLBACK` | sobreviven `[1, 3]` | AUDIT-001 |
| Lectura dentro de la transacción del runner | `EntityManager` la ve, `Repository` **no**, `QueryBuilder` sí | AUDIT-001 |
| Pool `max: 1`, conexión fijada y `dataSource.query()` en el mismo contexto | espera **indefinida** (más de 5 s) | AUDIT-002 |

## Base de datos (`virtex_test`)

| Medida | Valor |
|---|---|
| Tablas en `public` y `control_plane` | 260 |
| Con RLS / con `FORCE` | 201 / 201 |
| Sin RLS (clasificadas como globales o que cruzan empresas) | 59 |
| `virtex_app`: superusuario / `BYPASSRLS` / `CREATE` en `public` | no / no / no |
| Tablas propiedad de `virtex_app` | 0 |
| Privilegios de `virtex_app` (objetos) | SELECT 284 · INSERT 280 · UPDATE 273 · DELETE 269 |
| `REFRESH`/`DROP` de `analytical_report_data` como `virtex_app` | `must be owner` (AUDIT-003) |

## Pruebas y CI

| Medida | Valor |
|---|---|
| Suites con base de datos (`describeWithDb`) | 128 |
| …que mencionan `virtex_app` o `SET ROLE` | 6 |
| …que ejecutan dentro de un contexto de empresa | 2 |
| CI: `DB_USERNAME` de `nx run-many -t test` | `postgres` (superusuario) |
| CI: verificaciones repetidas como `virtex_app` | 11 |
| `tsc -p apps/backend/api/tsconfig.spec.json` | 19 archivos, 97 líneas de error |

Archivos de prueba que no compilan (ARQ-03 a medias):
`accounting/ledger-integrity`, `accounting/period-close`, `accounts-payable/accounts-payable`,
`accounts-payable/vendor-bills-data-transfer`, `audit-adjustments/audit-adjustments`,
`consolidation/consolidation`, `customers/customer-payments`,
`financial-reporting/cash-flow-statement`, `fixed-assets/fixed-asset-capitalization`,
`fixed-assets/fixed-asset-currency`, `fixed-assets/fixed-asset-events`,
`fixed-assets/fixed-asset-partial-disposal`, `fixed-assets/fixed-asset-register`,
`fixed-assets/fixed-asset-revaluation`, `fixed-assets/fixed-asset-tax-book`,
`inventory/inventory-posting`, `journal-entries/audit-adjustment`,
`organizations/organization-settings-sections`, `treasury/treasury`.

## Acceso a datos implícito

| Forma | Llamadas fuera de pruebas y migraciones |
|---|---|
| `dataSource.query(` / `connection.query(` | 139 |
| `dataSource.manager.` | 45 |
| `dataSource.getRepository(` | 44 |
| `manager.getRepository(` | 71 |
| `.catch(() => undefined/null/{}/[])` | 32 |

## Hallazgos presentes en la línea base

Los 16 hallazgos (AUDIT-001…016) del informe siguen presentes en `2f77a288`: los tres experimentos
reproducen los mismos resultados, y los archivos y líneas citados no han cambiado (árbol limpio,
mismo commit que el auditado).
