# Guía de acceso a datos

Cómo lee y escribe la base de datos un servicio de Virtex. La decisión está en
[ADR-0039](../adr/0039-unidad-de-trabajo-explicita.md) y las garantías en el
[contrato de `TenantUnitOfWork`](contrato-tenant-unit-of-work.md). El gate `npm run verify:data-access`
rechaza lo que esta guía prohíbe.

## Repositorios

```ts
// módulo
@Module({ imports: [TenantDataModule.forFeature([Invoice, InvoiceLine])], providers: [InvoicesService] })
export class InvoicesModule {}

// servicio
constructor(
  @InjectTenantRepository(Invoice) private readonly invoices: Repository<Invoice>,
  private readonly db: TenantUnitOfWork,
) {}
```

`TenantDataModule.forFeature` exporta también `TypeOrmModule.forFeature`. Así, el paquete de
TypeORM sigue conociendo las entidades, por ejemplo para sus validadores.

## Transacciones

```ts
await this.db.transaction(async (manager) => {
  await manager.save(invoice);
  await manager.getRepository(InvoiceLine).save(lines);
});
```

- Dentro de una petición, la transacción va en la conexión de la petición. Si ya hay una abierta,
  es un SAVEPOINT.
- Para pasar a un repositorio inyectado a la transacción: `manager.withRepository(this.invoices)`.
- Un efecto que no se puede deshacer (cola, correo, websocket) se registra con `AfterCommit` y no
  se lanza dentro del callback.

## SQL crudo

```ts
const rows = await this.db.query(`SELECT … WHERE organization_id = $1`, [organizationId]);
```

Va en la misma conexión que todo lo demás. Aunque la política ya filtre, escribe el `WHERE` de
la empresa: es la columna inicial de los índices, y una consulta que no dice de quién son los datos
que lee no se puede revisar.

## Trabajos, colas y crons

| Necesidad | Usa |
|---|---|
| Un trabajo de una empresa (procesador de cola, listener asíncrono) | `this.db.run(job.data.organizationId, () => …)` |
| Lo mismo, reutilizando la unidad de trabajo actual si es de esa empresa | `this.db.within(organizationId, () => …)` |
| Un cron para todas las empresas servibles | `this.db.forEachTenant(async (org) => …)` |
| Que solo una réplica ejecute el cron | `@ExclusiveJob()` debajo de `@Cron(...)` |

Un listener de eventos asíncrono abre su propia unidad de trabajo con `run`, porque la del emisor
puede haberse devuelto ya al pool.

## Helpers que reciben acceso a datos

Un helper declara `DataAccess` (`manager`, `query`, `transaction`, `getRepository`) y el servicio
le pasa su `TenantUnitOfWork`. Si el helper necesita la empresa, que la reciba como parámetro.

## En pruebas

- **Integración en PostgreSQL:** `openAppRoleHarness()` devuelve `{ admin, app, uow, asTenant }`.
  - Los servicios se montan con `db.uow.getRepository(X)` y `db.uow`.
  - El trabajo de una empresa se ejecuta dentro de `db.asTenant(org, …)`.
  - `db.app.getRepository(X)` es un repositorio del data source crudo, sin enrutar: no ve filas de
    ninguna empresa.
- **`TestingModule`:** se provee `{ provide: TenantUnitOfWork, useValue: … }` y
  `{ provide: tenantRepositoryToken(X), useValue: … }`.
- **Factorías `*.testing.ts`:** reciben un `TenantUnitOfWork`.

## Prohibido fuera de la plataforma

| No uses | Porque | En su lugar |
|---|---|---|
| `@InjectRepository(X)` | un repositorio del manager por defecto: sin empresa | `@InjectTenantRepository(X)` |
| `@InjectDataSource()` / `DataSource` como tipo | acceso a conexiones fuera de la unidad de trabajo | `TenantUnitOfWork` |
| `createQueryRunner()` | una segunda conexión del pool, sin empresa | `this.db.transaction(...)` |
| `TypeOrmModule.forFeature` | registra repositorios sin enrutar | `TenantDataModule.forFeature` |
| `repo.manager.connection` | la puerta trasera al `DataSource` | `TenantUnitOfWork` (`getMetadata` para metadatos) |

Una excepción de plataforma nueva se añade a `PLATFORM` en `tools/verify/data-access.mjs`, con su
motivo, y se revisa como cualquier cambio de seguridad.
