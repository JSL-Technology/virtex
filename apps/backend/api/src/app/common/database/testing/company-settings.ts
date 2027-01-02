import { DataSource, EntityManager } from 'typeorm';
import type { EntityMetadata } from 'typeorm';
import { DomainSettingsEntity } from '../../../shared/settings/domain-settings.entity';

/**
 * The company's configuration for a test, written where each field lives (ARQ-03, ADR-0040).
 *
 * Since ARQ-03 a company's settings are spread over the general `organization_settings` and one
 * table per owning domain. A suite that sets up «a company with these accounts and this tolerance»
 * names the fields; this routes each to the entity that owns it, from TypeORM's own metadata — not
 * from a list kept by hand.
 *
 * ## Why it names no domain
 *
 * This is the platform's test scaffolding, and the platform knows no domain (`verify:boundaries`).
 * It imported the nine settings entities and the seven domains' services, which made the platform's
 * tests depend on accounting, sales, finance, purchasing and identity at once. The settings tables
 * are found instead in the data source the suite opened: every entity that extends
 * {@link DomainSettingsEntity}, the platform's own base class, and the general row every company
 * has, by its table name. A domain that adds its settings table is then routed here without anyone
 * editing this file.
 *
 * What a typed list of fields gave, the routing keeps at run time and more strictly: a field no
 * settings entity has is refused (a misspelt or retired field is an error, not a silent no-op), and
 * so is a field two of them have (the old list wrote it to whichever came first).
 */
const GENERAL_SETTINGS_TABLE = 'organization_settings';

/** Bookkeeping columns every settings row has: never a setting of its own. */
const ROW_COLUMNS = new Set(['organizationId', 'updatedAt', 'id']);

/** A company's settings, field by field, as their entities name them. */
export type CompanySettingsFields = Readonly<Record<string, unknown>>;

function settingsTablesOf(manager: EntityManager): { general: EntityMetadata; domains: EntityMetadata[] } {
  const general = manager.connection.entityMetadatas.find((meta) => meta.tableName === GENERAL_SETTINGS_TABLE);
  if (!general) throw new Error(`The data source has no "${GENERAL_SETTINGS_TABLE}" entity`);
  const domains = manager.connection.entityMetadatas.filter(
    (meta) => typeof meta.target === 'function' && meta.target.prototype instanceof DomainSettingsEntity,
  );
  return { general, domains };
}

function route(tables: EntityMetadata[], fields: CompanySettingsFields): Map<EntityMetadata, Record<string, unknown>> {
  const byOwner = new Map<EntityMetadata, Record<string, unknown>>();
  for (const [field, value] of Object.entries(fields)) {
    const owners = ROW_COLUMNS.has(field)
      ? []
      : tables.filter((meta) => meta.columns.some((column) => column.propertyName === field));
    if (owners.length === 0) throw new Error(`No settings entity has a field "${field}"`);
    if (owners.length > 1) {
      throw new Error(`The field "${field}" is in more than one settings table: ${owners.map((o) => o.tableName).join(', ')}`);
    }
    const [owner] = owners;
    const values = byOwner.get(owner) ?? {};
    values[field] = value;
    byOwner.set(owner, values);
  }
  return byOwner;
}

/**
 * Create or change the company's settings. `organization_settings` is always written (it is the
 * row every company has); each domain's row only when one of its fields is given.
 */
export async function setCompanySettings(
  target: DataSource | EntityManager,
  organizationId: string,
  fields: CompanySettingsFields,
): Promise<void> {
  const manager = target instanceof DataSource ? target.manager : target;
  const { general, domains } = settingsTablesOf(manager);
  const byOwner = route([general, ...domains], fields);
  if (!byOwner.has(general)) byOwner.set(general, {});
  for (const [owner, values] of byOwner) {
    // Loaded and saved, as the settings stores write: an UPDATE with its previous row, which is
    // what the audit subscriber records.
    const repository = manager.getRepository<Record<string, unknown>>(owner.target);
    const existing = await repository.findOne({ where: { organizationId } });
    if (existing && !Object.keys(values).length) continue;
    // The books' currency has no default (migration 1790130300000): a test that creates the row
    // says which currency the company keeps its books in, as provisioning does.
    if (!existing && owner === general && !values['baseCurrency']) {
      throw new Error(`setCompanySettings: state baseCurrency when creating the settings of ${organizationId}`);
    }
    await repository.save(Object.assign(existing ?? repository.create({ organizationId }), values));
  }
}
