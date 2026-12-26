import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  DomainSettingsRegistry,
  DomainSettingsStore,
  SettingsFieldRule,
} from '../../contracts/settings/domain-settings.contract';
import { enumField } from '../../contracts/settings/settings-field-rules';
import { OrganizationSettings } from '../entities/organization-settings.entity';
import { findOrganizationBaseCurrency } from '../contracts/base-currency.contract';
import { OrgSettingsService } from './org-settings.service';

/**
 * The fields of the «Configuración» screen that are the organization's own: who it is fiscally
 * (ARQ-03). Everything else the screen edits belongs to another domain's table and reaches here
 * only through the registry.
 */
@Injectable()
export class OrganizationProfileSettingsStore implements DomainSettingsStore, OnModuleInit {
  readonly owner = 'organizations';
  readonly accounts = {};
  readonly fields: Readonly<Record<string, SettingsFieldRule>> = {
    // Spelled out against the column's own type rather than imported from localization: the
    // compiler still rejects a value the column cannot hold.
    taxpayerType: enumField(
      ['INDIVIDUAL', 'COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT', 'FOREIGN'] as const satisfies readonly `${NonNullable<OrganizationSettings['taxpayerType']>}`[],
      true,
    ),
  };

  constructor(
    private readonly registry: DomainSettingsRegistry,
    private readonly settings: OrgSettingsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async read(manager: EntityManager, organizationId: string): Promise<Record<string, unknown>> {
    const row = await manager.findOne(OrganizationSettings, {
      where: { organizationId },
      select: ['id', 'organizationId', 'taxpayerType'],
    });
    return { taxpayerType: row?.taxpayerType ?? null };
  }

  defaults(): Record<string, unknown> {
    // Unstated: the resolver treats the tenant as a company.
    return { taxpayerType: null };
  }

  /**
   * The organization's own row has no default to start from: its books' currency is stated, and the
   * books step writes the row with it (`ensureOrganizationSettings`) before the domains' rows are
   * opened. A company without it reached this step out of order, and is not provisioned half-way.
   */
  async open(manager: EntityManager, organizationId: string): Promise<void> {
    if ((await findOrganizationBaseCurrency(manager, organizationId)) === null) {
      throw new Error(
        `Organization ${organizationId} has no settings of its own: its books' currency is written before its domains' settings are opened.`,
      );
    }
  }

  async write(manager: EntityManager, organizationId: string, changes: Record<string, unknown>): Promise<void> {
    await this.settings.update(organizationId, changes as Partial<OrganizationSettings>, manager);
  }
}
