# Contrato de `TenantUnitOfWork`

Fuente: `apps/backend/api/src/app/shared/tenancy/tenant-unit-of-work.ts`. Decisión:
[ADR-0039](../adr/0039-unidad-de-trabajo-explicita.md).

## Qué es una unidad de trabajo

Una unidad de trabajo es **una conexión del pool en la que se fijó una empresa** con
`set_config('app.current_organization', …)`, más el `EntityManager` ligado a esa conexión. Lo
guarda `AsyncLocalStorage` (`TenantStore { organizationId, manager, actor? }`).

Se abre en tres sitios:

| Quién | Dónde | Tipo de conexión |
|---|---|---|
| Cada petición autenticada con empresa | `TenantConnectionInterceptor` | `request` |
| Un trabajo, cola o cron de una empresa | `TenantUnitOfWork.run(org, work)` (= `runAsTenantJob`) | `job` |
| Lo mismo, reutilizando la actual si es de esa empresa | `TenantUnitOfWork.within(org, work)` (= `withTenant`) | la actual o `job` |

La unidad de trabajo se cierra en `returnTenantConnection`:
- resetea la empresa;
- deshace cualquier transacción que haya quedado abierta;
- comprueba el estado de la conexión y, si no puede verificarlo, la destruye en vez de
  devolverla al pool (AUDIT-007).

## Garantías

| # | Garantía | Probada en |
|---|---|---|
| G1 | Dentro de una unidad de trabajo, `manager`, `query`, `transaction` y cada repositorio de `getRepository` / `@InjectTenantRepository` van por **su** conexión. | `tenant-unit-of-work.integration.spec.ts` |
| G2 | Fuera de una unidad de trabajo, `query` y `transaction` son las de `DataSource`: una conexión sin empresa, en la que RLS no devuelve filas de tenant y rechaza escrituras. | ídem |
| G3 | `organizationId()` y `tenantManager()` **lanzan** fuera de una unidad de trabajo; no caen a otra conexión. | ídem |
| G4 | `transaction` dentro de otra transacción es un SAVEPOINT de la misma conexión. Un `ROLLBACK` deshace todo lo escrito por cualquier punto de entrada: repositorio, manager, `withRepository`, query builder, SQL crudo. | `tenant-transactions.integration.spec.ts` |
| G5 | Un repositorio construido sobre un manager con conexión (`withRepository` en una transacción) conserva ese manager (AUDIT-001). | ídem y `tenant-unit-of-work.integration.spec.ts` |
| G6 | Solo se enruta a la unidad de trabajo **del mismo data source**. Otro data source (el administrador, otra base) conserva su pool y su rol. | `tenant-transactions.integration.spec.ts` |
| G7 | `run` abre una unidad de trabajo propia aunque se llame desde otra; `forEachTenant` abre una por empresa servible. | `tenant-unit-of-work.integration.spec.ts`, `for-each-tenant.spec.ts` |
| G8 | Cada conexión tomada del pool mientras hay una unidad de trabajo abierta del mismo data source se cuenta en `db_nested_connections_total`; la de la propia unidad de trabajo no. | `tenant-unit-of-work.integration.spec.ts` |
| G9 | Una conexión vuelve al pool sin empresa y sin transacción abierta, o se destruye. | `tenant-transactions.integration.spec.ts`, `act-as-tenant-within.spec.ts` |

## Lo que no ofrece, a propósito

- **`createQueryRunner`.** Una transacción se pide con `transaction`, que corre en la conexión
  de la unidad de trabajo. Un query runner propio sería una segunda conexión sin empresa.
- **Acceso al `DataSource`.** Lo único de él que expone son metadatos: `entityMetadatas`,
  `getMetadata` y `databaseType`. Leerlos no abre conexión ni ve ninguna empresa.
- **Un SAVEPOINT como garantía de aislamiento.** `simulate` exige una unidad de trabajo de la
  empresa pedida y se niega a empezar dentro de una transacción ya abierta
  (`SimulationNotIsolatedError`). Así evita que quien la llamó confirme después un SAVEPOINT.

## Errores

| Situación | Resultado |
|---|---|
| `organizationId()` / `tenantManager()` sin unidad de trabajo | `Error('No tenant unit of work: …')` |
| Escritura de otra empresa dentro de una unidad de trabajo | `QueryFailedError` de PostgreSQL (`row-level security`) |
| Pool agotado | error de pg-pool `timeout exceeded when trying to connect` dentro de `DB_POOL_ACQUIRE_TIMEOUT_MS`; se cuenta en `db_pool_acquire_timeouts_total` |
| `within(org)` dentro de una unidad de trabajo de **otra** empresa | abre una propia para `org` (no reutiliza la ajena; corregido en la fase 4) |

## Señales

`db_pool_connections{state}`, `db_pool_acquire_seconds{kind}`, `db_pool_acquire_timeouts_total{kind}`,
`db_nested_connections_total`, `db_connections_discarded_total{reason}`,
`db_transactions_rolled_back_on_release_total`. Ninguna lleva la organización como etiqueta.
