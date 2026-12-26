# Remediación — Fase 2: configuración por dominio (ARQ-03), auditoría declarada (AUDIT-009) y pruebas como la aplicación (AUDIT-005)

Fecha: 18-12-2026 · Rama `ccr-a3e4154a-chxead` · Commits `2f77a288` … `e155c7d5`.

Estados: **I** implementado · **P** probado (unitario) · **PG** verificado en PostgreSQL real como
`virtex_app` · **CI** verificado en CI · **Inf** pendiente de infraestructura · **Dep** pendiente de despliegue.

Ningún commit de esta fase está verificado todavía en CI. El paso `verify:app-role-suites` está
cableado en `ci.yml`, pero no hay ejecución de CI de esta rama que lo acredite.

## ARQ-03 — cada dominio es dueño de su configuración

Decisión en [ADR-0040](../adr/0040-configuracion-por-dominio.md).

| Cambio | Estado | Evidencia |
|---|---|---|
| Ocho tablas propias (`account_defaults`, `ledger_settings`, `fixed_asset_settings`, `procurement_settings`, `budget_settings`, `collections_settings`, `invoicing_settings`, `security_policies`). Cada una con PK por empresa, FK, RLS con `FORCE` y permisos de `virtex_app` | I · PG | migración `1790140600000-DomainOwnedSettings` con `down`; suites de cada dominio como `virtex_app` |
| Las cuentas por defecto con FK a `accounts` y guarda de mismo inquilino; los límites de la API como `CHECK` | I · PG | `database/same-tenant-references.spec.ts`; `organization-settings-sections.composition.spec.ts` (`CHK_collections_settings_reminder_days`) |
| `EntitySettingsStore` y `DomainSettingsProvider`: un registro que la pantalla de configuración resuelve; los valores por defecto salen del esquema | I · PG | suites de configuración y `verify:*` adaptados (`90c099b5`) |
| Las pruebas escriben la configuración donde vive (`setCompanySettings` por metadatos) | I · PG | tsc de specs de 97 errores a 0; suite completa de la API en verde en `9afc87b4` |

**Despliegue y recuperación.** La migración copia los valores tal como están y solo endurece dos
cosas, informando con `RAISE NOTICE` cuántas filas tocó:

- borra las cuentas por defecto inexistentes o ajenas;
- lleva al límite más cercano los valores fuera de rango.

Recuperación: `migration:revert` de esa migración, cuyo `down` restaura las columnas, las
restricciones y los valores.

## AUDIT-009 — la configuración trasladada dejaba de auditarse

| Cambio | Estado | Evidencia |
|---|---|---|
| `@Audited()` / `@NotAudited('motivo')` en la entidad; el suscriptor decide por la declaración, no por una lista escrita a mano | I · P · PG | `audit/audit-declarations.spec.ts` |
| `DomainSettingsEntity` hereda `@Audited()`: la configuración no puede quedar sin auditar | I · P | puerta: toda configuración auditada; las 51 tablas de la lista anterior siguen auditadas (el suelo solo sube) |
| El suscriptor identifica la fila por su clave primaria real (`organization_id`) | I · PG | `audit/financial-audit.spec.ts` como `virtex_app`: MFA y cuenta por defecto con autor, valor anterior y nuevo |
| `EntitySettingsStore.write`: lectura con bloqueo y `save()` en lugar de `upsert`, que llegaba como «creado» sin valor anterior | I · PG | mismo spec: el cambio por `SecurityPolicyService` es un `UPDATE` con `previousValue` |
| 40 entidades decididas: 11 pasan a auditarse y 29 declaran por qué no | I · P | `audit-declarations.spec.ts` |

La auditoría sigue siendo de aplicación (un suscriptor de TypeORM). La auditoría en la base de
datos, que cubre SQL crudo y operaciones masivas, es AUDIT-010, en la Fase 5.

## AUDIT-005 — las pruebas de base de datos corren como la aplicación

| Cambio | Estado | Evidencia |
|---|---|---|
| Arnés `openAppRoleHarness()`. `db.admin` hace los fixtures. `db.app` usa el rol `virtex_app`, y al abrirse verifica que es ese rol y que no tiene `BYPASSRLS`. `db.asTenant` abre una unidad de trabajo real. Opción `subscribers`. `close()` es idempotente | I · PG | `common/database/testing/integration-db.ts` |
| Verificador `verify:app-role-suites`, obligatorio en CI. Lista de excepciones que solo disminuye, declaración de suites de administrador por diseño con motivo, y exigencia de `close()` | I · P | prueba negativa con una suite falsa y un motivo corto: falla. Cableado en `.github/workflows/ci.yml` |
| **De 128 suites en excepción a 0.** Todas las suites con base de datos corren como `virtex_app`, salvo 6 declaradas de administrador por diseño (abajo) | I · PG | `tools/verify/app-role-suites.baseline.json` con `"exceptions": []`; cada lote, en verde en PostgreSQL antes de su commit |
| Guarda `storeOf`: la conexión de la unidad de trabajo no se entrega a otro `DataSource` (otra base, el administrador del arnés) | I · P · PG | contrato con casos negativos; `tenant-transactions.integration.spec.ts` |
| Regresión completa de la API en PostgreSQL al cerrar la fase | PG | ver «Regresión» |

Suites de administrador por diseño:

| Suite | Motivo |
|---|---|
| `database/neutral-chart-of-accounts.migration` | ejecuta una migración, que solo ejecuta el dueño del esquema |
| `database/split-procurement-manage.migration` | ejecuta `up` y `down` de una migración |
| `database/payment-terms.migration` | migra una base propia hacia delante y hacia atrás |
| `database/same-tenant-references` | fija las guardas de mismo inquilino en cada FK, la defensa de los caminos que RLS no cubre |
| `database/tenant-deletion` | el borrado de una empresa lo ejecuta el dueño del esquema |
| `accounting/ledger-invariants` | prueba que el esquema rechaza un asiento inválido de su escritor más privilegiado; como `virtex_app`, una denegación de RLS haría pasar cada prueba de rechazo sin llegar a la restricción |

Cómo se escriben estas pruebas: [guía de pruebas multi-tenant](../guias/pruebas-multi-tenant.md).

## Fallos reales que destapó correr como la aplicación

Ninguno se veía mientras las suites corrían como administrador, que se salta RLS.

| Fallo | Corrección | Estado | Evidencia |
|---|---|---|---|
| **Anulación de secuencias (ANECF).** El registro de lo que se dijo a la DGII se guardaba «fuera de la transacción». Dentro de la unidad de trabajo, el repositorio corre en la misma conexión. Si la DGII aceptaba y luego fallaba el cierre del rango, el registro ACCEPTED se revertía y el reintento declaraba el tramo por segunda vez | El registro se confirma en una conexión propia de la empresa (`runAsTenantJob`), mientras el rango sigue bloqueado en la transacción de la petición | I · PG | `bd5e3653`; la prueba `dgii-document-events.void-range` 9/9 como `virtex_app` (fallaba antes de la corrección). Al integrar main la sustituyó su R-18, que cierra el rango primero y transmite sin transacción abierta; lo prueba `einvoicing/regimes/do/dgii-range-void.integration.spec.ts`, que ahora corre como `virtex_app` |
| **Consolidación.** La eliminación de financiación intercompañía sumaba los dos lados en el contexto de la matriz. El lado de la filial (sus líneas y su cuenta intercompañía) se leía como cero bajo RLS, y la cuenta por pagar intragrupo no se eliminaba | Cada lado se lee en el contexto de su miembro (`groupScope.read`) | I · PG | `db31b802`; `consolidation.spec.ts` 23/23 (esperaba 0, recibía 1000) |
| **Comprobación previa de límites del plan** (`PlanLimitCheckGuard`). Los guards de NestJS corren antes que el interceptor que abre la unidad de trabajo. Bajo RLS el guard cuenta cero y siempre deja pasar | **Pendiente (Fase 4).** La garantía real se mantiene: `enforceLimit` cuenta dentro de la transacción del handler | I (prueba) · PG | `lifetime-quota.integration.spec.ts`: fuera de la unidad de trabajo responde `true` con la cuota llena; dentro, `false` |

## Limitaciones y lo que queda para fases posteriores

- **Dos conexiones durante la consulta a la DGII.** Están acotadas por el *acquire timeout* del
  pool (AUDIT-002). Es una señal a observar en la Fase 7.
- **Dos transacciones concurrentes dentro de una misma unidad de trabajo** comparten conexión y
  fallan con un error poco claro. La `TenantUnitOfWork` de la Fase 4 debe rechazarlo con un error
  explícito y ofrecer un `independent(work)` para lo que deba confirmarse aparte.
- **La unidad de trabajo debe abrirse antes de los guards** (Fase 4). Hoy, todo guard que lea
  datos de la empresa lo hace sin contexto.
- **Tablas cruzadas sin RLS.** `organizations`, `organization_invitations`,
  `intercompany_transactions` y otras: como `virtex_app` y sin contexto se pueden insertar
  `organizations`, `roles` (también de otra empresa), `users` y `user_roles`. Es AUDIT-008, en la
  Fase 5. Las pruebas migradas ya lo dejan a la vista.
- **El parche de tenancy sigue presente.** Lo elimina la Fase 4 (AUDIT-006).

## Regresión

Suite completa de la API contra PostgreSQL (`virtex_test`), dos workers, sobre `e155c7d5`:
**422 suites, 5353 pruebas, todas en verde** (265 s). Las suites con base de datos corren como
`virtex_app`, salvo las seis declaradas.

Antes de la fase había 420 suites y 5337 pruebas (`9afc87b4`). La diferencia son pruebas nuevas;
ninguna se quitó ni se desactivó.
