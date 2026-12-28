import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ChoicePage, PartyChoice, PartyPurpose } from '@virtex/shared/types';
import { Repository } from 'typeorm';
import { CustomerStatus } from '@virtex/shared/types';

import { choicePage } from '../common/database/choices';
import type { PartyChoicesQueryDto } from '../common/dto/party-choices.dto';
import { CUSTOMER_MATCHES } from './customer-matches';
import { Customer } from './entities/customer.entity';

/** For each purpose, the condition a customer meets. */
const SERVES: Record<PartyPurpose, string> = {
  any: 'TRUE',
  document: `customer."status" <> '${CustomerStatus.INACTIVE}'`,
};

/** The customers a field offers for what they are wanted for, by name. */
@Injectable()
export class CustomerChoicesService {
  constructor(@InjectRepository(Customer) private readonly customers: Repository<Customer>) {}

  page(organizationId: string, asked: PartyChoicesQueryDto): Promise<ChoicePage<PartyChoice>> {
    return choicePage(
      this.customers
        .createQueryBuilder('customer')
        .select(['customer.id', 'customer.companyName', 'customer.taxId', 'customer.paymentTermDays'])
        .where('customer.organizationId = :organizationId', { organizationId }),
      asked,
      { serves: SERVES[asked.purpose], matches: CUSTOMER_MATCHES, order: ['customer.companyName'] },
      (customer) => ({
        id: customer.id,
        name: customer.companyName,
        taxId: customer.taxId ?? null,
        paymentTermDays: customer.paymentTermDays ?? null,
      }),
    );
  }
}
