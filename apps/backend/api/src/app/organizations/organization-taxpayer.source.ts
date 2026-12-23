import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TaxpayerSubjectRegistry, TaxpayerSubjectSource, WatchedTaxpayer } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { canonicalizeTaxId } from '../markets';
import { PERMISSIONS } from '../shared/permissions';
import { Organization } from './entities/organization.entity';

/** The company itself, offered to whoever watches the taxpayers' registry: what stops its own documents. */
@Injectable()
export class OrganizationTaxpayerSource implements TaxpayerSubjectSource, OnModuleInit {
  readonly type = 'ORGANIZATION' as const;
  readonly permission = PERMISSIONS.SETTINGS_EDIT_COMPANY;
  readonly listLink = '/overview#settings/fiscal';

  constructor(
    private readonly registry: TaxpayerSubjectRegistry,
    @InjectRepository(Organization) private readonly organizations: Repository<Organization>,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  link(): string {
    return this.listLink;
  }

  async withTaxIds(organizationId: string, countryCode: string, taxIds: readonly string[]): Promise<WatchedTaxpayer[]> {
    return (await this.records(organizationId, countryCode, 0)).filter((own) => taxIds.includes(own.taxId));
  }

  async records(organizationId: string, countryCode: string, offset: number): Promise<WatchedTaxpayer[]> {
    if (offset > 0) return [];
    // tenant-scope-guard-allow: the company's own row, by its id; `organizations` is the directory of tenants.
    const own = await this.organizations.findOne({ where: { id: organizationId }, select: ['id', 'legalName', 'taxId', 'country'] });
    if (!own?.taxId || own.country?.toUpperCase() !== countryCode.toUpperCase()) return [];
    return [{ subjectId: own.id, name: own.legalName, taxId: canonicalizeTaxId(countryCode, own.taxId) }];
  }
}
