# ADR-0042 · El cubo analítico es una tabla con RLS que mantiene la base de datos

**Estado:** Aceptada · 2026-12-18
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** hallazgo AUDIT-003 de la auditoría de parches; [ADR-0039](0039-parche-de-tenancy-acotado.md); migración `1790140800000-AnalyticalLedgerFacts`

> ADR-0041 sustituye a ADR-0039 (Fase 4).

## Contexto

El cubo analítico era una vista materializada, `analytical_report_data`. Tenía tres problemas:

1. **No tenía RLS.** PostgreSQL no aplica políticas a una vista materializada. El aislamiento
   dependía solo del `WHERE organization_id` de cada consulta. Era la única parte del producto
   sin esa red de seguridad.
2. **Exigía DDL desde la aplicación.**
   - Para mantenerla al día, `REFRESH MATERIALIZED VIEW`.
   - Para añadir una dimensión, `DROP` y `CREATE MATERIALIZED VIEW` desde una petición.

   Las dos operaciones exigen ser el dueño de la vista. `virtex_app` no lo es, y no debe serlo.
   Por eso los dos endpoints fallaban con «must be owner», y el refresco horario también, cada hora
   y en silencio.
3. **Era un solo objeto para todos los inquilinos.** Al reconstruirla se recalculaban todas las
   empresas, y la acción de un cliente cambiaba lo que los demás podían consultar.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Dar a `virtex_app` la propiedad de la vista | Le da DDL al rol de la aplicación, y la vista seguiría sin RLS. |
| Una vista materializada por empresa | Miles de objetos de esquema, DDL en el alta de cada empresa, y siguen sin RLS. |
| Vista normal (no materializada) con `security_invoker` | Hereda la RLS de las tablas base, pero cada consulta recalcula el join del libro entero de la empresa. Para un cubo es el coste equivocado. |
| Refresco mediante una función `SECURITY DEFINER` | Resuelve el DDL pero no la RLS, y sigue recalculando a todos los inquilinos en cada refresco. |
| **Tabla de hechos mantenida por triggers** | Elegida. |

## Decisión

1. **`analytical_ledger_facts` es una tabla.**
   - Tiene una fila por valoración de una línea de un asiento contabilizado (`Posted` o `Modified`).
   - Lleva `organization_id NOT NULL`, la política `tenant_isolation` con `FORCE`, guardas
     same-tenant y claves foráneas en cascada a la línea, al asiento y a la empresa.
   - Las dimensiones son un objeto `jsonb` con índice GIN. Las claves van en minúsculas y con `_`
     en lugar de espacios, como las nombra la consulta.
2. **La aplicación solo lee.**
   - `virtex_app` tiene `SELECT` y nada más; se le revoca lo que le daba `ALTER DEFAULT PRIVILEGES`.
   - Las escrituras las hacen funciones `SECURITY DEFINER`, propiedad del rol de migraciones y con
     `search_path` fijo.
3. **La base mantiene el cubo en la misma transacción que el libro.**
   - Hay triggers por sentencia con tablas de transición sobre `journal_entries`,
     `journal_entry_lines`, `journal_entry_line_valuations`, `accounts` y `account_segments`.
   - Una sentencia masiva paga un solo refresco.
   - No hay ventana de desfase, y un rollback del asiento deshace también sus hechos.
4. **Las funciones que puede llamar la aplicación se acotan por sí mismas.**
   - Son dos: `analytics_rebuild_organization()` y `analytics_fact_drift()`.
   - Leen `app.current_organization` y se niegan a ejecutarse sin él (`42501`).
   - El rol de migraciones es superusuario o tiene `BYPASSRLS`, así que dentro de estas funciones
     la RLS no protege nada. El acotamiento es explícito y no confía en la política.
5. **Comprobación horaria en lugar de refresco.**
   - El cron compara los hechos de cada empresa con su libro mediante `forEachTenant`.
   - Si encuentra diferencias, lo registra, reconstruye esa empresa y emite métricas sin etiqueta de
     organización:
     - `analytics_fact_drift_rows_total{kind}`;
     - `analytics_fact_repairs_total`;
     - `analytics_fact_check_failures_total`;
     - `analytics_fact_check_last_success_timestamp_seconds`.
   - La alerta de obsolescencia es `time() - analytics_fact_check_last_success_timestamp_seconds > 7200`.
6. **Sin entidad TypeORM.** La tabla no es de TypeORM, que nunca debe sincronizarla ni escribirla.

## Consecuencias

**Ventajas:**

- El cubo tiene la misma red de seguridad que el resto del producto.
- Desaparece el DDL en tiempo de ejecución.
- Una dimensión nueva es un dato, no un cambio de esquema.
- Ningún inquilino puede afectar al cubo de otro.

**Costes:**

- Cada contabilización paga el refresco de su asiento dentro de su transacción. Es un `DELETE` más
  un `INSERT` acotados por `journal_entry_id`, que es un índice.
- Renombrar una cuenta actualiza todos sus hechos. Ocurre pocas veces, pero en una cuenta con mucho
  movimiento es una sentencia grande.

**Endpoints:**

- Una sola ruta, `POST analytical-reporting/rebuild-facts`, recalcula solo la empresa que llama.
- Pide los controles de las dos que reemplaza, `refresh-view` y `synchronize-view`: el permiso de
  inquilino `analytics:rebuild_facts`, el de plataforma `platform:analytics:rebuild_facts` y un
  step-up de un solo uso (`1790203200000-AnalyticsRebuildFactsPermission`, F-21).
- Un fallo llega al manejador central con su causa; ya no sale como un 400 con el mensaje de la base.

**Correcciones incluidas:**

- Agrupar por varias dimensiones solo agrupaba por la última y fallaba.
- El total paginado contaba las filas del primer grupo, no el número de grupos.

**Limitaciones:**

- Una escritura que se salte los triggers no se refleja hasta la comprobación horaria, que la
  repara. Es el caso de `session_replication_role = replica` o de un `TRUNCATE` hecho por el dueño.
- La comprobación recorre el libro de cada empresa una vez por hora, que es el mismo coste que
  tenía el refresco. Con libros muy grandes habrá que dividirla por periodo.

## Estado en el código

| Pieza | Dónde |
|---|---|
| Tabla, RLS, funciones y triggers | `database/migrations/1790140800000-AnalyticalLedgerFacts.ts` (con `down`, que restaura la vista materializada) |
| Retiro de `analytical_report_data`, la vista que se conservó sobre los hechos para la versión anterior | `database/migrations/1790202900000-AnalyticViewRetired.ts` |
| Consulta, reconstrucción y desfase | `analytical-reporting/analytical-reporting.service.ts` |
| Comprobación horaria | `analytical-reporting/analytical-reporting.cron.ts` |
| Métricas | `analytical-reporting/analytical-metrics.ts` |
| Clasificación (sin vistas materializadas) | `shared/tenancy/tenant-table-classification.ts` |

## Cómo se verifica

- `analytical-reporting/analytical-ledger-facts.spec.ts`: 17 pruebas en PostgreSQL como `virtex_app`
  que cubren los triggers, la imposibilidad de escribir, la RLS sin `WHERE`, las consultas, la
  reconstrucción acotada y el cron con sus métricas.
  - Con el trigger de estado desactivado, fallan 10.
- `npm run verify:rls`: la tabla tiene política; no hay vistas materializadas sin declarar.
- `database/same-tenant-references.spec.ts`: la FK al asiento tiene su guarda.
- `npm run check:schema-drift`: sin desfase sobre una base creada desde cero.
- La migración se probó ida, vuelta e ida contra la base de pruebas, con los mismos 2627 hechos
  antes y después.
