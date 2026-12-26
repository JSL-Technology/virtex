import type { EntityManager } from 'typeorm';
import type { TenantUnitOfWork } from '../tenancy/tenant-unit-of-work';
import type { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata';
import type {
  DomainSettingsStore,
  ExpectedAccountType,
  SettingsFieldRule,
} from '../../contracts/settings/domain-settings.contract';
import type { DomainSettingsEntity } from './domain-settings.entity';
import { onceInTransaction } from '../database/once-in-transaction';

type FieldOf<T> = Extract<Exclude<keyof T, keyof DomainSettingsEntity>, string>;

export interface EntitySettingsStoreOptions<T extends DomainSettingsEntity> {
  /** The module that owns the table (its folder). */
  readonly owner: string;
  readonly entity: new () => T;
  /** Policy fields of the entity, each with its rule. */
  readonly fields?: Partial<Record<FieldOf<T>, SettingsFieldRule>>;
  /** Default-account fields of the entity, each with the account type it requires. */
  readonly accounts?: Partial<Record<FieldOf<T>, ExpectedAccountType>>;
}

/**
 * A {@link DomainSettingsStore} over one TypeORM entity: the one implementation every domain's
 * settings use, so reading «the company's row, or the schema's defaults» and writing «only the
 * fields named» are written once (ARQ-03).
 *
 * The defaults come from the column metadata — the `DEFAULT` the migration declares — so the value
 * a new company starts with has one definition, in the schema, not a second copy in code.
 */
export class EntitySettingsStore<T extends DomainSettingsEntity> implements DomainSettingsStore {
  readonly owner: string;
  readonly fields: Readonly<Record<string, SettingsFieldRule>>;
  readonly accounts: Readonly<Record<string, ExpectedAccountType>>;
  private readonly entity: new () => T;

  constructor(
    private readonly db: TenantUnitOfWork,
    options: EntitySettingsStoreOptions<T>,
  ) {
    this.owner = options.owner;
    this.entity = options.entity;
    this.fields = (options.fields ?? {}) as Record<string, SettingsFieldRule>;
    this.accounts = (options.accounts ?? {}) as Record<string, ExpectedAccountType>;
  }

  /**
   * The manager of the unit of work in progress: inside a request or a tenant job, the tenant's own
   * (`TenantUnitOfWork`, ADR-0041); outside one, the pool's,
   * where row-level security shows nothing — so a read outside a tenant reads the defaults rather
   * than another company's row.
   */
  contextManager(): EntityManager {
    return this.db.manager;
  }

  /** The company's row, or — when it never changed these settings — a transient row of defaults. */
  async load(manager: EntityManager, organizationId: string): Promise<T> {
    return loadDomainSettings(manager, this.entity, organizationId);
  }

  async read(manager: EntityManager, organizationId: string): Promise<Record<string, unknown>> {
    this.columns();
    const row = (await this.load(manager, organizationId)) as unknown as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const field of [...Object.keys(this.fields), ...Object.keys(this.accounts)]) out[field] = row[field] ?? null;
    return out;
  }

  defaults(): Record<string, unknown> {
    this.columns();
    return schemaDefaults(this.db.getMetadata(this.entity).columns);
  }

  async open(manager: EntityManager, organizationId: string): Promise<void> {
    // Every column but the company's takes its schema default. Arbitrated by the table's key, the
    // company: beside a person's first edit or another provisioning, one row stays and this changes
    // nothing.
    await manager
      .createQueryBuilder()
      .insert()
      .into(this.entity)
      .values({ organizationId } as never)
      .orIgnore()
      .execute();
  }

  /**
   * Change the fields named: the first change creates the row (the other columns take their schema
   * default), later ones change only what was named.
   *
   * Read, locked, then saved — not an upsert. TypeORM reports an upsert to subscribers as an
   * INSERT with no previous row, so every change of a company's configuration reached the audit
   * trail as «created», without what it was before (AUDIT-009). `save` on the locked row is an
   * UPDATE with its previous values.
   *
   * Runs in the caller's transaction when there is one (as a savepoint), or in one of its own. Two
   * people creating the row at once meet on the primary key: the loser retries once, and then finds
   * the row and updates it — the same outcome the upsert gave, with its trail.
   */
  async write(manager: EntityManager, organizationId: string, changes: Record<string, unknown>): Promise<void> {
    this.columns();
    const allowed = new Set([...Object.keys(this.fields), ...Object.keys(this.accounts)]);
    for (const field of Object.keys(changes)) {
      if (!allowed.has(field)) throw new Error(`${this.owner} settings do not hold "${field}".`);
    }
    if (Object.keys(changes).length === 0) return;

    const apply = (em: EntityManager) => async (): Promise<void> => {
      const repository = em.getRepository(this.entity);
      const current = await repository.findOne({
        where: { organizationId } as never,
        lock: { mode: 'pessimistic_write' },
      });
      const row = current ?? repository.create({ organizationId } as never);
      Object.assign(row, changes, { updatedAt: new Date() });
      await repository.save(row as never);
    };
    try {
      await manager.transaction((em) => apply(em)());
    } catch (error) {
      if ((error as { driverError?: { code?: string } }).driverError?.code !== '23505') throw error;
      await manager.transaction((em) => apply(em)());
    }
  }

  private checkedColumns: ColumnMetadata[] | null = null;

  /**
   * The entity's own columns, read from the metadata once it exists (the data source initialises
   * after providers are constructed). The first read also proves every declared field is a column:
   * a field the entity lacks would read as `undefined` and write nothing, silently.
   */
  private columns(): ColumnMetadata[] {
    if (this.checkedColumns) return this.checkedColumns;
    const columns = this.db
      .getMetadata(this.entity)
      .columns.filter((column) => column.propertyName !== 'organizationId' && column.propertyName !== 'updatedAt');
    const declared = new Set(columns.map((column) => column.propertyName));
    for (const field of [...Object.keys(this.fields), ...Object.keys(this.accounts)]) {
      if (!declared.has(field)) throw new Error(`${this.entity.name} has no column "${field}" (${this.owner}).`);
    }
    this.checkedColumns = columns;
    return columns;
  }
}

/**
 * A company's settings row of a domain, or — when it never changed them — a transient row of the
 * schema's defaults. For a domain's own services that already hold the transaction's manager; the
 * same read every store does, so «no row» means the same thing everywhere.
 */
export async function loadDomainSettings<T extends DomainSettingsEntity>(
  manager: EntityManager,
  entity: new () => T,
  organizationId: string,
): Promise<T> {
  const row = await manager.findOne(entity, { where: { organizationId } as never });
  if (row) return row;
  return Object.assign(new entity(), schemaDefaults(manager.connection.getMetadata(entity).columns), { organizationId });
}

/**
 * `loadDomainSettings` read once for the whole transaction (`onceInTransaction`, R-15): for a posting
 * path that consults the same settings several times while it holds a fiscal number or a lock.
 * Outside a transaction it reads every time. What it returns is shared: read it, do not change it.
 */
export function readDomainSettings<T extends DomainSettingsEntity>(
  manager: EntityManager,
  entity: new () => T,
  organizationId: string,
): Promise<Readonly<T>> {
  return onceInTransaction(manager, entity, organizationId, () => loadDomainSettings(manager, entity, organizationId));
}

function schemaDefaults(columns: readonly ColumnMetadata[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const column of columns) {
    if (column.propertyName === 'organizationId' || column.propertyName === 'updatedAt') continue;
    out[column.propertyName] = columnDefault(column);
  }
  return out;
}

/** A column's schema default as the value an entity holds; `null` for a nullable column without one. */
function columnDefault(column: ColumnMetadata): unknown {
  const raw = column.default;
  if (raw === undefined || typeof raw === 'function') return null;
  // An array column declares its default as PostgreSQL writes it, `{-3,1,7}`.
  if (column.isArray && typeof raw === 'string') {
    const body = raw.trim().replace(/^\{|\}$/g, '');
    const numeric = column.type === 'int' || column.type === 'integer';
    return body ? body.split(',').map((item) => (numeric ? Number(item.trim()) : item.trim())) : [];
  }
  return raw;
}
