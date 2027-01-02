# Remediación — Fase 3: modelo analítico sin DDL (AUDIT-003), `DB_SYNCHRONIZE` (AUDIT-011), credenciales fiscales (AUDIT-012) y revisión de AUDIT-007

Fecha: 18-12-2026 · Rama `ccr-a3e4154a-chxead` · Commits `dd6080cb` … `080c9e68`.

Estados:

- **I**: implementado.
- **P**: probado (unitario).
- **PG**: verificado en PostgreSQL real como `virtex_app`.
- **CI**: verificado en CI.
- **Inf**: pendiente de infraestructura.
- **Dep**: pendiente de despliegue.

Ningún commit de esta fase está verificado todavía en CI.

## AUDIT-003 — el cubo analítico

Decisión en [ADR-0042](../adr/0042-modelo-analitico-incremental.md).

| Cambio | Estado | Evidencia |
|---|---|---|
| `analytical_ledger_facts`: tabla con `tenant_isolation` y `FORCE`, guardas same-tenant y FK en cascada. Sustituye a la vista materializada sin RLS | I · PG | `npm run verify:rls` (202 tablas con política, 0 vistas materializadas); `same-tenant-references.spec.ts` |
| `virtex_app` solo tiene `SELECT`. Escribir o llamar a las funciones internas da `42501` | I · PG | `analytical-ledger-facts.spec.ts` › «only the database writes it» |
| Triggers por sentencia (asientos, líneas, valoraciones, cuentas y segmentos) que mantienen el cubo en la misma transacción. Un rollback no deja nada | I · PG | `analytical-ledger-facts.spec.ts` › «the database keeps it current». Con el trigger de estado desactivado fallan 10 de 17 |
| `analytics_rebuild_organization()` y `analytics_fact_drift()` se acotan a `app.current_organization` y se niegan sin él | I · PG | «rebuild and drift»: reconstruir A no toca B |
| La aplicación no emite DDL. `refresh-view` y `synchronize-view` recalculaban solo a quien llama y conservaban sus controles; las reemplaza `rebuild-facts`, con los controles de las dos (F-21) | I · PG | `analytical-reporting.service.ts`; `route-authorisation.spec.ts` en verde |
| Cron horario: comprueba, repara y emite métricas sin etiqueta de organización | I · PG | «the hourly check finds a drift, repairs it, and counts it without naming the company» |
| Corregidos el group by de varias dimensiones y el total paginado | I · PG | «groups by several dimensions at once, and counts the groups»; «pages over groups» |
| Migración con backfill y `down` que restaura la vista | I · PG | Ida, vuelta e ida en `virtex_test`: 2627 hechos, igual que las filas de la vista |
| La baseline crea `typeorm_metadata` si falta. Sin ninguna `ViewEntity`, TypeORM ya no la crea y una base nueva fallaba en la primera migración | I · PG | `npm run check:schema-drift` sobre una base creada desde cero: sin desfase |

**Despliegue y recuperación**

- Todo ocurre dentro de la transacción de la migración. Si algo falla, la vista queda intacta.
- Los triggers se crean antes del backfill. Si algo se escapa, la primera comprobación horaria lo
  detecta y lo repara.
- `migration:revert` restaura la vista materializada con sus columnas de dimensión e índices.
- El coste del backfill es un `INSERT … SELECT` del libro completo, el mismo que tenía un `REFRESH`.

## AUDIT-011 — `DB_SYNCHRONIZE`

| Cambio | Estado | Evidencia |
|---|---|---|
| Joi: `valid(false)` fuera de `development` y `test` | I · P | `env.validation.spec.ts` › «refuses to let a deployment synchronize the schema» |
| `schemaSynchronization()`: misma regla en `app.module.ts`, con lectura estricta y error si se activa fuera de dev/test | I · P | `database/schema-synchronization.spec.ts` |
| El seeder de BI nunca sincroniza. Leía el entorno sin validar y la cadena `'false'` es truthy, así que `DB_SYNCHRONIZE=false` **sí** sincronizaba | I | `bi/seeder.module.ts`; `dim_time` viene de la baseline |

## AUDIT-012 — credenciales fiscales del proceso

| Cambio | Estado | Evidencia |
|---|---|---|
| `EINVOICE_PROCESS_TENANT` vincula el canal del proceso a una empresa. Las demás no lo ven | I · P · PG | `process-fiscal-binding.integration.spec.ts` (dos empresas); `transmission-config.spec.ts` |
| `EINVOICE_<CC>_TAXPAYER_ID` es obligatorio y debe coincidir con el `tax_id` de esa empresa | I · P · PG | «refuses the credential when the declared taxpayer is the other company's» |
| El arranque falla si la empresa vinculada no existe, o si se usa `allow` con más de una empresa en la base | I · PG | «does not boot …» (dos pruebas) |
| `allow` queda obsoleto: se acepta una versión con aviso, solo con una empresa, y cada uso lo vuelve a comprobar | I · P | «the deprecated switch serves only a database of one company» |
| DGII: el ambiente fijado por el proceso solo aplica a la empresa vinculada | I · P | `dgii-config.service.spec.ts` |
| Certificados de firma: el titular ya se validaba frente al `tax_id` al subirlos y al firmar | sin cambios | `signing-certificate.service.ts`; `signing-readiness.service.ts` (`assertStoredCertificateUsable`) |

**Despliegue.** Un despliegue que use hoy `EINVOICE_PROCESS_CREDENTIALS=allow` necesita dos
variables nuevas: `EINVOICE_PROCESS_TENANT` y `EINVOICE_<CC>_TAXPAYER_ID`.

- Sin la segunda, la credencial del proceso deja de usarse y se avisa con el nombre de la variable.
- Con más de una empresa en la base, la API no arranca hasta fijar la primera.

Estado: **Dep**.

## AUDIT-007 — revisión

En la Fase 1 quedó un `.catch(() => undefined)` en la ruta de error de `actAsTenantWithin`.

- Si la transacción está abortada (`25P02`), el rollback descarta el ajuste y se relanza el error
  original.
- Cualquier otro fallo se relanza como `AggregateError`, porque la transacción podría seguir
  actuando como el otro inquilino.

Estado: **I · P**. Evidencia: `shared/tenancy/act-as-tenant-within.spec.ts`. Ya no queda ningún
`.catch(() => undefined)` en `shared/tenancy`.

## Otras correcciones de la fase

Las ocho entidades de configuración por dominio (Fase 2) no declaraban la FK a `organizations`
que crea su migración, y `check:schema-drift` proponía borrarla. Ahora la declaran (`dd6080cb`).

Nota: el borrado de la entidad de datos de informe analítico (`git show dd6080cb^:apps/backend/api/src/app/analytical-reporting/entities/analytical-report-data.entity.ts`) quedó dentro de `dd6080cb` y no
del commit de AUDIT-003. El efecto es el mismo y ya estaba publicado, así que no se reescribió el
historial.

## Regresión

Suite completa de la API en PostgreSQL con `-w 2`: **426 suites y 5387 pruebas, todas en verde**
(286 s). También pasan:

- `tsc` de la aplicación y de los specs, sin errores;
- `verify:rls`;
- `verify:app-role-suites`;
- `check:schema-drift`.

## Limitaciones

- Una escritura que se salte los triggers no se refleja en el cubo hasta la siguiente comprobación
  horaria. Es el caso del dueño con `session_replication_role = replica` o de un `TRUNCATE`.
- La comprobación horaria recorre el libro de cada empresa. Para libros muy grandes habrá que
  dividirla por periodo.
- La identidad de una credencial de tipo token no se puede leer del token. La declara el operador
  (`TAXPAYER_ID`) y el sistema la contrasta con la empresa.
- Las credenciales fiscales de un inquilino, cifradas en `fiscal_regime_settings`, no llevan la
  empresa como dato autenticado del cifrado.
  - La RLS impide que la aplicación copie una fila a otra empresa.
  - El dueño del esquema sí podría hacerlo.
  - Queda para la Fase 6.
