import { Inject, Injectable, Optional } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import { EntityManager, Repository } from 'typeorm';
import { OrganizationSettings } from '../entities/organization-settings.entity';
import { Organization } from '../entities/organization.entity';
import { BadRequestError } from '../../i18n/localized.exception';
import { TenantCurrencyService } from './tenant-currency.service';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * The organization's own settings row: its books' currency, fiscal classification, mail identity,
 * brand and regional format (ARQ-03). Each domain's configuration is read from the domain itself.
 */
@Injectable()
export class OrgSettingsService {
  constructor(
    @InjectTenantRepository(OrganizationSettings)
    private readonly repo: Repository<OrganizationSettings>,
    @Optional() @Inject(CACHE_MANAGER) private readonly cache?: Cache,
  ) {}

  async getForOrg(
    organizationId: string,
    manager?: EntityManager,
  ): Promise<OrganizationSettings | null> {
    if (manager) {
      return manager
        .getRepository(OrganizationSettings)
        .findOne({ where: { organizationId } });
    }
    return this.repo.findOne({ where: { organizationId } });
  }

  async requireForOrg(
    organizationId: string,
    manager?: EntityManager,
  ): Promise<OrganizationSettings> {
    const settings = await this.getForOrg(organizationId, manager);
    if (!settings) {
      throw new BadRequestError('shared.organization_settings_not_found');
    }
    return settings;
  }

  /**
   * How the company appears on the documents it e-mails: its chosen sender name, or its commercial
   * or legal name; its chosen reply address, or its e-mail on file; and the blind copy, if any.
   * `configured` carries the stored values alone, for the settings form.
   */
  async mailIdentity(organizationId: string): Promise<{
    senderName: string;
    replyTo: string | null;
    copyTo: string | null;
    configured: { senderName: string | null; replyTo: string | null; copyTo: string | null };
    defaults: { senderName: string; replyTo: string | null };
  }> {
    const [settings, organization] = await Promise.all([
      this.repo.findOne({ where: { organizationId } }),
      this.repo.manager.findOne(Organization, { where: { id: organizationId } }),
    ]);
    const defaults = {
      senderName: organization?.commercialName?.trim() || organization?.legalName || '',
      replyTo: organization?.email?.trim() || null,
    };
    const configured = {
      senderName: settings?.mailSenderName ?? null,
      replyTo: settings?.mailReplyTo ?? null,
      copyTo: settings?.mailCopyTo ?? null,
    };
    return {
      senderName: configured.senderName || defaults.senderName,
      replyTo: configured.replyTo || defaults.replyTo,
      copyTo: configured.copyTo,
      configured,
      defaults,
    };
  }

  async update(
    organizationId: string,
    partial: Partial<OrganizationSettings>,
    manager?: EntityManager,
  ): Promise<OrganizationSettings> {
    const repo = manager
      ? manager.getRepository(OrganizationSettings)
      : this.repo;

    let settings = await repo.findOne({ where: { organizationId } });
    if (!settings) {
      settings = repo.create({ organizationId, ...partial });
    } else {
      Object.assign(settings, partial);
    }
    const saved = await repo.save(settings);
    if (partial.baseCurrency !== undefined) {
      // Every session must format in the new currency from its next response on.
      await this.cache?.del(TenantCurrencyService.key(organizationId)).catch(() => undefined);
    }
    if (partial.regionalFormat !== undefined) {
      // Every member's next response must carry the new format.
      await this.cache?.del(TenantCurrencyService.formatKey(organizationId)).catch(() => undefined);
    }
    return saved;
  }
}
