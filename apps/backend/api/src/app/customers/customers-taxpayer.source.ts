import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TaxpayerSubjectRegistry, TaxpayerSubjectSource, WatchedTaxpayer } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { WatchedParties } from '../contracts/taxpayer-registry/watched-parties';
import { PERMISSIONS } from '../shared/permissions';
import { Customer, CustomerStatus } from './entities/customer.entity';

/** Customers, offered to whoever watches the taxpayers' registry: every one not set inactive. */
@Injectable()
export class CustomersTaxpayerSource implements TaxpayerSubjectSource, OnModuleInit {
  readonly type = 'CUSTOMER' as const;
  readonly permission = PERMISSIONS.CUSTOMERS_VIEW;
  readonly listLink = '/contacts/customers';
  private readonly parties: WatchedParties<Customer>;

  constructor(
    private readonly registry: TaxpayerSubjectRegistry,
    @InjectRepository(Customer) customers: Repository<Customer>,
  ) {
    this.parties = new WatchedParties(customers, (customer) => customer.companyName ?? '', (query) => query.andWhere('party.status <> :inactive', { inactive: CustomerStatus.INACTIVE }));
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  link(id: string): string {
    return `/contacts/customers/${id}/edit`;
  }

  withTaxIds(organizationId: string, countryCode: string, taxIds: readonly string[]): Promise<WatchedTaxpayer[]> {
    return this.parties.withTaxIds(organizationId, countryCode, taxIds);
  }

  records(organizationId: string, countryCode: string, offset: number, limit: number): Promise<WatchedTaxpayer[]> {
    return this.parties.page(organizationId, countryCode, offset, limit);
  }
}
