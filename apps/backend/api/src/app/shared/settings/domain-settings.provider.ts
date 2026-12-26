import { OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { TenantUnitOfWork } from '../tenancy/tenant-unit-of-work';
import { BadRequestError } from '../../i18n/localized.exception';
import { DomainSettingsRegistry } from '../../contracts/settings/domain-settings.contract';
import type { DomainSettingsEntity } from './domain-settings.entity';
import { EntitySettingsStore, EntitySettingsStoreOptions } from './entity-settings.store';

/**
 * What a domain's settings service extends (ARQ-03, ADR-0040): it registers the domain's store with
 * the registry the «Configuración» screen resolves fields through, and gives the domain's own code
 * a typed read of its row.
 *
 * ```ts
 * @Injectable()
 * export class ProcurementSettingsService extends DomainSettingsProvider<ProcurementSettings> {
 *   constructor(db: TenantUnitOfWork, registry: DomainSettingsRegistry) {
 *     super(db, registry, { owner: 'procurement', entity: ProcurementSettings, fields: {…} });
 *   }
 * }
 * ```
 */
export abstract class DomainSettingsProvider<T extends DomainSettingsEntity> implements OnModuleInit {
  readonly store: EntitySettingsStore<T>;

  protected constructor(
    protected readonly db: TenantUnitOfWork,
    private readonly registry: DomainSettingsRegistry,
    options: EntitySettingsStoreOptions<T>,
  ) {
    this.store = new EntitySettingsStore(db, options);
  }

  onModuleInit(): void {
    this.registry.register(this.store);
  }

  /**
   * The company's settings for this domain — its row, or the schema defaults when it has none.
   * Pass the caller's manager to read inside its transaction and tenant scope.
   */
  load(organizationId: string, manager: EntityManager = this.store.contextManager()): Promise<T> {
    return this.store.load(manager, organizationId);
  }

  /** Change these fields, as a person's edit does: each checked by its rule first. */
  async change(
    organizationId: string,
    changes: Partial<Omit<T, keyof DomainSettingsEntity>>,
    manager: EntityManager = this.store.contextManager(),
  ): Promise<T> {
    const accepted: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(changes)) {
      const rule = this.store.fields[field];
      if (rule) {
        const verdict = rule.validate(value);
        if (!verdict.ok) throw new BadRequestError(verdict.key, { field, ...(verdict.params ?? {}) });
        accepted[field] = verdict.value;
      } else {
        accepted[field] = value;
      }
    }
    await this.store.write(manager, organizationId, accepted);
    return this.load(organizationId, manager);
  }
}
