# Remediación — Fase 1: contención de AUDIT-001, 002, 004 y 007

Fecha: 12-12-2026 · Rama `ccr-a3e4154a-chxead` · Commits `d8fee9da` … `4a852d7d`.

Fase 1 **contiene**: cierra los caminos por los que se perdía dinero o integridad, con pruebas
contra PostgreSQL real. **No elimina** el parche de tenancy; eso es la Fase 4 (AUDIT-006). Lo que
sigue en pie por depender del parche está en «Limitaciones».

Estados: **I** implementado · **P** probado (unitario) · **PG** verificado en PostgreSQL real como
`virtex_app` · **CI** verificado en CI · **Inf** pendiente de infraestructura · **Dep** pendiente de despliegue.

## AUDIT-001 — las escrituras de una transacción sobrevivían a su ROLLBACK

| Cambio | Estado | Evidencia |
|---|---|---|
| `Repository.manager` deja de redirigir un repositorio construido sobre un manager con conexión propia (`runner.manager.getRepository`, `withRepository`, el manager de una transacción) | I · P · PG | sondas ad hoc contra PostgreSQL durante la fase, no conservadas en el repositorio: sobrevivían `[1, 3]` → `[]`, y un `Repository` veía sus 5 filas. Lo que probaban dejó de existir con el parche (Fase 4); la garantía la prueban ahora `shared/tenancy/tenant-unit-of-work.integration.spec.ts` y el caso «runs with TypeORM untouched» |
| El campo interno del manager es **no enumerable**: `EntityManager.withRepository` lo copiaba con su *spread* y devolvía el manager por defecto | I · PG | caso `withRepository` de `tenant-transactions.integration.spec.ts` |
| `simulate()` (`shared/transactions/simulation.ts`): transacción completa, nunca SAVEPOINT, sobre la conexión de la propia unidad de trabajo; rechaza arrancar dentro de una transacción o para otra empresa; fuera de una petición abre su propia unidad de trabajo de tenant | I · PG | 6 pruebas `simulate` en el mismo spec |
| `previewIssue` usa `simulate`. Antes abría un runner aparte: lo escrito por repositorios inyectados (numeración, contabilización, inventario, cuota) iba a la conexión de la petición en *autocommit* | I · PG | `verify:invoicing`: huella de **182 tablas** del inquilino y **todas las secuencias** idéntica antes y después; 86/86 |
| Efectos no reversibles durante la simulación: correo y autoridades fiscales se niegan (`assertNotSimulating`); la cuota no bloquea caché ni cuenta ni notifica | I · PG | prueba `assertNotSimulating`; `verify:invoicing` |
| Aviso de cuota y exceso permitido esperan al commit (`AfterCommit`) — también en emisiones reales que se revierten | I · PG | suites `saas/*` y `billing-state` 248/248 |
| `regimeSubmissionsToSend`: de `Set<id>` de proceso a `WeakSet<Invoice>` | I | ya no retiene ids de previsualizaciones ni de emisiones revertidas |

## AUDIT-002 — una conexión anidada podía esperar para siempre

| Cambio | Estado | Evidencia |
|---|---|---|
| `connectionTimeoutMillis` = `DB_POOL_WAIT_MS` (30 s por defecto, acotado a 0,1–120 s en el esquema de entorno; se llamó `DB_POOL_ACQUIRE_TIMEOUT_MS` hasta unificarlo con el de main) | I · PG | sonda ad hoc durante la fase, no conservada: «STILL WAITING» → error `timeout exceeded…` en 1,5 s. En el repositorio lo prueban «fails in bounded time» (`shared/tenancy/tenant-transactions.integration.spec.ts`) y, tras integrar main, «refuses with a 503, instead of waiting for ever, what finds no connection in time» (`shared/tenancy/tenant-job-pool.integration.spec.ts`) |
| `TENANCY_NESTED_CONNECTIONS=count\|throw`: `throw` rechaza la segunda conexión con un error que nombra la alternativa | I · PG | sonda con `throw` |
| Métricas: `db_pool_acquire_seconds{kind}`, `db_pool_acquire_timeouts_total`, `db_nested_connections_total`, `db_connections_discarded_total{reason}`, `db_transactions_rolled_back_on_release_total`, `db_failures_total{family}`, `db_pool_connections{state}` — sin ids de empresa como etiqueta | I | `shared/observability/data-access-metrics.ts` |
| Filtro de excepciones: 503 **diferenciado** — `DATABASE_SATURATED` (con `Retry-After`), `DATABASE_UNAVAILABLE` (08xxx, 53300, 57P0x, ECONNREFUSED…), `DATABASE_TIMEOUT` (57014); 409 para 55P03; **el rechazo de RLS sigue siendo 500** (es un defecto) y se cuenta; el resto de errores de BD sigue siendo 500 | I · P | 9 pruebas en `i18n-exception.filter.spec.ts` |

## AUDIT-004 — el cierre registraba «depreciación realizada» con activos sin cargar

| Cambio | Estado | Evidencia |
|---|---|---|
| `DepreciationPort.runForPeriod` devuelve `DepreciationPeriodOutcome` (cargados, total, **omitidos con motivo**) | I · PG | — |
| El cierre lanza `accounting.period_close.depreciation_incomplete` con activos y motivos; dentro de su transacción, así que el período queda abierto y nada queda contabilizado | I · PG | `period-close.spec.ts` 27/27, prueba nueva con un activo cargable y uno huérfano: período `OPEN`, saldo 0, 0 corridas; corregido, cierra y carga 4 000 |
| `performed` significa «se cargó algo» (como la revaluación) | I · PG | — |

## AUDIT-007 — tres implementaciones de devolver la conexión al pool

| Cambio | Estado | Evidencia |
|---|---|---|
| `shared/tenancy/tenant-connection.ts` es la única: abrir (adquisición medida, sello del tenant) y devolver (liquida la transacción, `RESET`, **verifica** que no quedó tenant ni transacción; si algo falla, **destruye** la conexión) | I · P · PG | prueba «returns every connection to the pool clean» (vacía el pool y examina cada conexión) |
| La usan el interceptor HTTP, `runAsTenantJob` y los runners anidados del parche | I · PG | contratos del parche y `group-scope.spec.ts` actualizados con la verificación |

## Hallazgos nuevos encontrados durante la fase

| Hallazgo | Estado |
|---|---|
| **Disparador roto en producción potencial**: `virtex_po_line_received_within_tolerance` leía `organization_settings.po_receipt_over_tolerance_bps`, eliminada por `DomainOwnedSettings` (PostgreSQL no rastrea dependencias PL/pgSQL). Toda recepción por encima de lo pedido fallaba | Corregido con la migración `1790000100000` · PG (`verify:purchasing` 42/42) |
| Sin guarda contra ese tipo de rotura | `verify:function-bodies` en CI tras las migraciones · probado con 3 errores sembrados |
| Cuatro scripts `verify:*` consultaban columnas trasladadas por ARQ-03 | Corregido · invoicing 86, purchasing 42, ledger 28, fixed-assets 94, todos sin fallos |
| `invoice.credit-note-created` y `invoice.debit-note-created` se emiten **dentro** de la transacción | Pendiente → Fase 6 (mismo patrón `AfterCommit`) |

## Verificación ejecutada

- `tsc` de la app: 0 errores. `tsc` de specs: 30 líneas de error, todas en los ficheros de la línea base (ARQ-03, Fase 2); ninguna en ficheros tocados aquí. Antes: 97.
- `verify:env-schema`, `verify:env-gating`, `verify:function-bodies`: correctos.
- Jest en PostgreSQL (`virtex_test`): `tenant-transactions` 13/13, `period-close` 27/27, `saas` + `billing-state` 248/248.
- Jest unitario de tenancy, i18n, saas, mail, config, invoices, accounting, fixed-assets, shared: los fallos que quedan son de la línea base (compilación ARQ-03 y `period-status.spec.ts`, que falla igual en `2f77a288`).

## Limitaciones (hasta la Fase 4)

- `dataSource.query` / `dataSource.manager` dentro de una petición siguen abriendo una segunda conexión. Ahora es **acotado** (timeout, métrica, política `throw`), no imposible. La Fase 4 lo elimina con `TenantUnitOfWork` y una puerta contra esos accesos.
- `TENANCY_NESTED_CONNECTIONS` queda en `count` por defecto hasta que la Fase 4 migre los 146 accesos; activar `throw` antes rompería esos caminos.
- CI aún no ha ejecutado estos commits: estado **CI** pendiente.
