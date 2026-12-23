import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TaxpayerSubjectRegistry, TaxpayerSubjectSource, WatchedTaxpayer } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { WatchedParties } from '../contracts/taxpayer-registry/watched-parties';
import { PERMISSIONS } from '../shared/permissions';
import { Supplier } from './entities/supplier.entity';

/**
 * Suppliers, offered to whoever watches the taxpayers' registry. A blocked one too: it may be the
 * authority's state that blocked it, and then the news is that it is over.
 */
@Injectable()
export class SuppliersTaxpayerSource implements TaxpayerSubjectSource, OnModuleInit {
  readonly type = 'SUPPLIER' as const;
  readonly permission = PERMISSIONS.SUPPLIERS_VIEW;
  readonly listLink = '/contacts/suppliers';
  private readonly parties: WatchedParties<Supplier>;

  constructor(
    private readonly registry: TaxpayerSubjectRegistry,
    @InjectRepository(Supplier) suppliers: Repository<Supplier>,
  ) {
    this.parties = new WatchedParties(suppliers, (supplier) => supplier.name);
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  link(id: string): string {
    return `/contacts/suppliers/${id}/edit`;
  }

  withTaxIds(organizationId: string, countryCode: string, taxIds: readonly string[]): Promise<WatchedTaxpayer[]> {
    return this.parties.withTaxIds(organizationId, countryCode, taxIds);
  }

  records(organizationId: string, countryCode: string, offset: number, limit: number): Promise<WatchedTaxpayer[]> {
    return this.parties.page(organizationId, countryCode, offset, limit);
  }
}
