# Remediación — Fase 4: retirada del parche de tenancy (AUDIT-006)

Fecha: 18-12-2026 · Rama `ccr-a3e4154a-chxead` · Commits desde `1e5efd89`.

Estados:

- **I**: implementado.
- **P**: probado (unitario).
- **PG**: verificado en PostgreSQL real como `virtex_app`.
- **CI**: verificado en CI.
- **Inf**: pendiente de infraestructura.
- **Dep**: pendiente de despliegue.

Ningún commit de esta fase está verificado todavía en CI.

Decisión: [ADR-0041](../adr/0041-unidad-de-trabajo-explicita.md), que reemplaza a
[ADR-0039](../adr/0039-parche-de-tenancy-acotado.md). Documentos de apoyo:
[contrato de `TenantUnitOfWork`](contrato-tenant-unit-of-work.md) y
[guía de acceso a datos](guia-acceso-a-datos.md).

## Qué se hizo

| Cambio | Estado | Evidencia |
|---|---|---|
| `TenantUnitOfWork`, `TenantRepository`, `TenantDataModule.forFeature` e `@InjectTenantRepository` | I · PG | `tenant-unit-of-work.integration.spec.ts`: 10 pruebas como `virtex_app` sobre TypeORM sin modificar |
| 344 ficheros de servicios, módulos y pruebas migrados por agrupación (identidad, contabilidad, finanzas, ventas, compras, inventario, configuración, RRHH, inteligencia, reportes, plataforma) | I · P · PG | `tsc` de la app y de las pruebas sin errores; `verify:boot` resuelve el grafo; regresión completa en verde |
| Casos que se migraron a mano: alta JIT por SSO (una transacción en la empresa del IdP), limpieza de refresh tokens (`@ExclusiveJob`), listener de facturación y moneda funcional (`db.run`), ajustes por dominio (`getMetadata`) | I · PG | `rls-runtime` (SSO); `sso-domain-claims.spec.ts`; regresión |
| Parche retirado (último estado: `git show 46540038^:apps/backend/api/src/app/shared/tenancy/tenant-repository.patch.ts`), su spec de contrato, su llamada en `tenancy.module.ts`, la opción `withoutTenancyPatch` del arnés, `TYPEORM_VERIFIED_RANGE` y `TENANCY_NESTED_CONNECTIONS` | I · PG | prueba «runs with TypeORM untouched»: `Repository.prototype` no define `manager` |
| Gate `verify:data-access` en CI, con una lista de excepciones que solo baja | I | lista: de 362 ficheros a **0**; sin usos nuevos |
| `db_nested_connections_total` sin parche, a partir del evento `acquire` de pg-pool | I · PG | «counts a connection taken while holding one, and not the unit of work's own» |
| `verify:rls-runtime` prueba el camino real: los repositorios inyectados y la unidad de trabajo. Además comprueba que el `DataSource` sin parchear no ve filas de ninguna empresa | I · PG | 17 de 17 comprobaciones como `virtex_app` |

## Defectos encontrados al retirar el parche

Quitar el enrutado implícito sacó a la luz dos defectos de producción y una suposición errónea en
las pruebas.

| Defecto | Impacto | Corrección | Evidencia |
|---|---|---|---|
| `withTenant` / `within(org)` reutilizaba la unidad de trabajo abierta **fuese de la empresa que fuese**. | Llamado con la empresa B dentro de una petición de la empresa A, el trabajo corría como A. RLS impedía leer filas de B, pero el código leía las de A creyendo que eran de B: destinatarios de avisos, ajustes a aplicar. | Solo reutiliza la unidad de trabajo si es de la misma empresa y del mismo data source; en cualquier otro caso abre una propia. | «within reuses the open unit of work only for the same company…». Con el código anterior, falla. |
| `PlanLimitCheckGuard` → `checkLimit` se ejecutaba **antes** de abrirse la unidad de trabajo de la petición, porque Nest ejecuta los guards antes que los interceptores. | Sin empresa fijada, RLS devolvía cero filas de uso. El pre-chequeo decía siempre «hay cupo» y guardaba esa respuesta en caché durante 60 s. `enforceLimit`, dentro de la transacción, seguía impidiendo el exceso real. | `checkLimit` abre la unidad de trabajo de la empresa (`within`). | `lifetime-quota.integration.spec.ts`: pre-chequeo «como lo llama el guard». Con el código anterior, falla. |
| Pruebas que montaban servicios con repositorios del `DataSource` crudo. | Funcionaban solo porque el parche las enrutaba en silencio. Al retirarlo, RLS rechazaba sus escrituras. Es el fallo cerrado que se buscaba: ninguna llegó a ver datos de otra empresa. | Ahora usan `db.uow`. La prueba de concurrencia del plan de cuentas abre sus dos conexiones de empresa con `openTenantConnection`. | regresión completa |

## Ajustes en otros gates

- **`verify:boundaries`** contaba `this.db.transaction(async (manager) => …)` como si se entregara
  el manager a otro módulo. Ahora excluye solo la unidad de trabajo: es quien abre la transacción,
  igual que antes `DataSource`. El resultado queda estrictamente mejor que en HEAD (471 casos
  frente a 475), sin ninguno nuevo. El resto de lo que señala este gate ya estaba antes.
- **`queue-tenancy.spec.ts`** acepta `db.run(job.data.organizationId, …)` además de `runAsTenantJob`.

## Verificación

| Comprobación | Resultado |
|---|---|
| Regresión completa (`jest -w 2`, PostgreSQL 16) | **426/426 suites, 5389/5389 pruebas** |
| `verify:boot` | grafo resuelto |
| `verify:rls-runtime` como `virtex_app` | 17/17 |
| `verify:data-access`, `verify:cron-exclusive`, `verify:tenancy`, `verify:tenant-scope`, `verify:app-role-suites`, `verify:env-schema`, `verify:env-gating` | en verde |
| `verify:boundaries`, `date-columns`, `ledger`, `date-validators`, `product-scope`, `security` | fallan igual en HEAD: son problemas previos o del entorno (`NODE_ENV`, dependencias de escritorio). No los introduce esta fase |

## Despliegue y recuperación

- La fase no cambia el esquema ni datos. El despliegue es el de cualquier versión de la API.
- **Rollback:** volver a la versión anterior de la API. El parche regresa con ella, y la base no
  necesita ningún cambio.
- **Señal tras el despliegue:** `db_nested_connections_total` debe quedarse en 0. Si sube, hay
  código de plataforma tomando una segunda conexión dentro de una petición.
- `TENANCY_NESTED_CONNECTIONS` deja de leerse. Si un entorno la tiene definida se ignora, porque
  la validación de entorno admite claves desconocidas. Conviene quitarla de los manifiestos.

## Limitaciones

Están descritas en ADR-0041, sección «Limitaciones que no se eliminan»:

- no hay modo `throw` en ejecución para las conexiones anidadas;
- las primitivas de plataforma siguen usando `DataSource`, pero están enumeradas y justificadas;
- el rango `~0.3.31` de TypeORM se mantiene por política de dependencias, no por el aislamiento.
