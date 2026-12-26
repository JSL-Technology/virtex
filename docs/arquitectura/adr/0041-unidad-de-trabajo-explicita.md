# ADR-0041 · El acceso a datos pasa por una unidad de trabajo explícita; TypeORM queda sin parchear

**Estado:** Aceptada · 2026-12-18
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Sustituye a:** [ADR-0039](0039-parche-de-tenancy-acotado.md)
**Relacionados:** hallazgos AUDIT-001, AUDIT-002 y AUDIT-006 de la auditoría de parches;
[contrato de `TenantUnitOfWork`](../remediacion/contrato-tenant-unit-of-work.md);
[guía de acceso a datos](../remediacion/guia-acceso-a-datos.md)

## Contexto

El aislamiento por empresa descansa en RLS: cada política lee `app.current_organization` de la
conexión. La aplicación tiene que garantizar que todas las consultas de una petición o de un
trabajo van por la conexión en la que se fijó esa empresa.

Hasta ahora lo garantizaba el parche de tenancy (`git show 46540038^:apps/backend/api/src/app/shared/tenancy/tenant-repository.patch.ts`). Al cargarse
`TenancyModule` reescribía tres miembros de los prototipos de TypeORM:

- `Repository.prototype.manager`;
- `DataSource.prototype.transaction`;
- `DataSource.prototype.createQueryRunner`.

ADR-0039 lo acotó, pero dejó el problema de fondo (AUDIT-006):

- **La garantía no se ve.** Ningún servicio dice de qué conexión lee. Funciona porque una
  librería se comporta distinto de como está publicada.
- **Depende de detalles internos de TypeORM**: cómo asigna `manager` el constructor, qué métodos
  llaman a `createQueryRunner`. Eso obligaba a fijar `~0.3.31` y a mantener una prueba de contrato
  que se rompería con cualquier versión que cambiara esos detalles.
- **Alcanza a todo lo que use TypeORM en el proceso**, incluidos otros data sources y el arnés de
  pruebas. Para corregir AUDIT-001 y AUDIT-007 hubo que añadirle excepciones (`storeOf`, el
  campo no enumerable).
- **Las conexiones anidadas (AUDIT-002) se detectaban dentro del propio parche** y solo en las
  rutas que una prueba llegaba a recorrer.

## Decisión

1. **`TenantUnitOfWork` es el único acceso a datos de la aplicación.** Es un provider global de
   `TenancyModule`. Expone lo que los servicios usaban de `DataSource`, con la misma firma:
   - `manager`, `query`, `transaction`, `getRepository`;
   - metadatos: `entityMetadatas`, `getMetadata`, `databaseType`.

   A eso añade:
   - `organizationId()` y `tenantManager()`, que fallan cerrados fuera de una unidad de trabajo;
   - `inTenant()`;
   - `run`, `within` y `forEachTenant`, para abrir unidades de trabajo propias.

   Dentro de una unidad de trabajo, todo va por su conexión. Fuera de ella, `query` y
   `transaction` son las de `DataSource`: sin empresa fijada, RLS no devuelve nada.
2. **Los repositorios se inyectan como `TenantRepository`:**
   - se registran con `TenantDataModule.forFeature([...])`;
   - se piden con `@InjectTenantRepository(X)`;
   - el token es `tenantRepositoryToken(X)`.

   `TenantRepository` hereda de `Repository`. Cuando se construye con el manager por defecto,
   define en la instancia un accesor propio para `manager`, que resuelve el de la unidad de
   trabajo en curso. Construido con un manager que ya tiene conexión, conserva ese manager; así
   `withRepository` dentro de una transacción sigue en la transacción (AUDIT-001). Solo usa la API
   pública de TypeORM y no toca ningún prototipo.
3. **El parche se retira por completo.** Se eliminan:
   - el fichero del parche y su prueba de contrato (último estado: `git show 46540038^:apps/backend/api/src/app/shared/tenancy/tenant-repository.patch.ts` y `git show 46540038^:apps/backend/api/src/app/shared/tenancy/tenant-repository.patch.contract.spec.ts`);
   - la llamada en `tenancy.module.ts`;
   - la opción `withoutTenancyPatch` del arnés;
   - `TYPEORM_VERIFIED_RANGE` y la variable `TENANCY_NESTED_CONNECTIONS`.

   Una prueba lo deja asentado: `Repository.prototype` no define `manager`.
4. **Un gate impide volver atrás: `verify:data-access`**, en CI.
   - Prohíbe fuera de la plataforma:
     - `@InjectRepository` y `@InjectDataSource`;
     - parámetros de tipo `DataSource`;
     - `createQueryRunner(` y `TypeOrmModule.forFeature`;
     - `.manager.connection`.
   - La lista de excepciones (`data-access.baseline.json`) solo puede bajar. Empezó en 362
     ficheros y queda en 0.
   - Los ficheros de plataforma están enumerados en el propio gate, cada uno con su motivo:
     - las primitivas de tenancy;
     - migraciones y CLI;
     - el arnés de pruebas;
     - la observabilidad del pool;
     - el lock de `exclusive-job`;
     - los dos suscriptores que se registran en el data source;
     - la configuración del data source.
5. **Las conexiones anidadas se cuentan sin parche.** `observePool` escucha el evento público
   `acquire` de pg-pool. Cuenta en `db_nested_connections_total` cada conexión que se toma mientras
   hay una unidad de trabajo abierta del mismo data source. La conexión de la propia unidad de
   trabajo se adquiere fuera de su contexto (`openTenantConnection`), así que no cuenta.

## Alternativas consideradas

- **Mantener el parche autoverificado (ADR-0039).** Se descarta: la garantía seguía dependiendo
  de detalles internos y sin estar explícita.
- **`EntityManager` por petición con alcance `REQUEST` de Nest.** Se descarta. Obligaría a
  instanciar el grafo de servicios en cada petición, porque el alcance `REQUEST` se propaga a todo
  lo que lo inyecta. Además no sirve para trabajos, colas ni crons, que no tienen petición.
- **Repositorios personalizados de TypeORM (`Repository.extend`).** No resuelven a qué conexión
  van: se construyen igualmente sobre el manager por defecto.
- **`typeorm-transactional` u otras librerías basadas en CLS.** Parchean los mismos prototipos
  que se quieren dejar intactos.

Lo que se adopta solo usa mecanismos documentados:
- `AsyncLocalStorage` de Node;
- el constructor público de `Repository`;
- la inyección por token de Nest;
- el evento `acquire` de pg-pool.

## Limitaciones que no se eliminan

- **Ya no hay un modo que rechace en ejecución las conexiones anidadas**
  (`TENANCY_NESTED_CONNECTIONS=throw`). Ese modo vivía en el parche y nadie lo activaba: ni CI ni
  el arnés lo configuraban.
  - La prevención es ahora estática: el código de aplicación no puede pedir una conexión propia.
    Además cubre todo el código, no solo las rutas que una prueba recorre.
  - El contador muestra si alguna se cuela por código de plataforma.
- **Las primitivas de plataforma siguen usando `DataSource` directamente.** Están enumeradas, y
  añadir una exige editar el gate y justificarla en su revisión.
- **`TenantRepository` depende de una propiedad del lenguaje.** Un accesor propio de la instancia
  tiene prioridad sobre el campo que asignó el constructor base. No depende de cómo implemente
  TypeORM sus métodos internos. Si una versión futura declarara `manager` como no configurable,
  `defineProperty` lanzaría un error al construir: fallaría de forma visible.
- **El rango `~0.3.31` de TypeORM se mantiene.** Ya no lo exige el aislamiento, pero ampliarlo es
  una decisión de dependencias aparte, y la regla de la remediación es no cambiar versiones sin
  motivo.

## Evidencia

| Comprobación | Resultado |
|---|---|
| `verify:data-access` | 0 ficheros en la lista de excepciones; sin usos nuevos |
| `tsc` de la app y de las pruebas | sin errores |
| `verify:boot` | el grafo de módulos se resuelve sin el parche |
| `tenant-unit-of-work.integration.spec.ts` (PostgreSQL, `virtex_app`) | 10 pruebas: enrutado por empresa, `within` solo reutiliza la misma empresa, cierre fuera de contexto, transacciones y savepoints, `withRepository`, cache de repositorios, `run`/`forEachTenant`, contador de conexiones anidadas |
| `tenant-transactions.integration.spec.ts` (PostgreSQL, `virtex_app`) | ROLLBACK por todos los puntos de entrada, conexiones devueltas limpias, aislamiento entre data sources, `simulate` |
| Regresión completa sin el parche | 426/426 suites, 5389/5389 pruebas ([fase 4](../remediacion/04-fase-4-unidad-de-trabajo.md)) |
| `verify:rls-runtime` como `virtex_app` | 17/17, incluida «el DataSource sin parchear no ve filas de empresa dentro de una petición» |

## Consecuencias

- La conexión de cada consulta se ve en el código: es `this.db` o un repositorio inyectado con
  `@InjectTenantRepository`.
- Un servicio montado a mano con repositorios del `DataSource` crudo, cosa que ahora solo ocurre
  en pruebas, no lee ni escribe datos de ninguna empresa. RLS lo rechaza. Ese es justo el fallo
  que aparecía en las pruebas al retirar el parche, y se corrigió en cada una.
- Actualizar TypeORM deja de poner en juego el aislamiento.
