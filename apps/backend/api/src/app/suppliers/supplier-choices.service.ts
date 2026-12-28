import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ChoicePage, PartyChoice, PartyPurpose } from '@virtex/shared/types';
import { Repository } from 'typeorm';

import { choicePage } from '../common/database/choices';
import type { PartyChoicesQueryDto } from '../common/dto/party-choices.dto';
import { supplierIsOpen } from './contracts/open-supplier';
import { Supplier } from './entities/supplier.entity';
import { SUPPLIER_MATCHES } from './supplier-matches';

/** For each purpose, the condition a supplier meets. */
const SERVES: Record<PartyPurpose, string> = {
  any: 'TRUE',
  document: supplierIsOpen('supplier'),
};

/** The suppliers a field offers for what they are wanted for, by name. */
@Injectable()
export class SupplierChoicesService {
  constructor(@InjectRepository(Supplier) private readonly suppliers: Repository<Supplier>) {}

  page(organizationId: string, asked: PartyChoicesQueryDto): Promise<ChoicePage<PartyChoice>> {
    return choicePage(
      this.suppliers
        .createQueryBuilder('supplier')
        .select(['supplier.id', 'supplier.name', 'supplier.taxId', 'supplier.paymentTermDays'])
        .where('supplier.organizationId = :organizationId', { organizationId }),
      asked,
      { serves: SERVES[asked.purpose], matches: SUPPLIER_MATCHES, order: ['supplier.name'] },
      (supplier) => ({
        id: supplier.id,
        name: supplier.name,
        taxId: supplier.taxId ?? null,
        paymentTermDays: supplier.paymentTermDays ?? null,
      }),
    );
  }
}
