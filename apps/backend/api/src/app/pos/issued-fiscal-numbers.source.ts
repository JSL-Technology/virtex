import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  FiscalNumberStretch,
  IssuedFiscalNumbersSource,
} from '../contracts/fiscal-records/issued-fiscal-numbers.contract';
import { IssuedFiscalNumbersRegistry } from '../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { PosSale } from './entities/pos-sale.entity';
import { PosSaleReturn } from './entities/pos-sale-return.entity';

/** The till receipts and return credit notes that carry a number drawn from a range, voided sales included. */
@Injectable()
export class PosIssuedFiscalNumbers implements IssuedFiscalNumbersSource, OnModuleInit {
  readonly sourceName = 'pos';

  constructor(private readonly registry: IssuedFiscalNumbersRegistry) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Receipts and the credit notes of returns alike: both draw from the company's ranges. */
  async countWithin(manager: EntityManager, stretch: FiscalNumberStretch): Promise<number> {
    const [sales, returns] = await Promise.all(
      [PosSale, PosSaleReturn].map((entity) =>
        manager
          .getRepository<PosSale | PosSaleReturn>(entity)
          .createQueryBuilder('doc')
          .where('doc.organizationId = :organizationId', { organizationId: stretch.organizationId })
          .andWhere('doc.fiscalDocumentType = :documentType', { documentType: stretch.documentType })
          .andWhere('doc.fiscalSeries = :series', { series: stretch.series })
          .andWhere('doc.fiscalSequence BETWEEN :from AND :to', { from: stretch.from, to: stretch.to })
          .getCount(),
      ),
    );
    return sales + returns;
  }
}
