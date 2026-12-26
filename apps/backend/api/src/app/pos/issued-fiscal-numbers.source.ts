import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  FiscalNumberStretch,
  IssuedFiscalNumbersSource,
} from '../contracts/fiscal-records/issued-fiscal-numbers.contract';
import { IssuedFiscalNumbersRegistry } from '../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { PosSale } from './entities/pos-sale.entity';
import { PosSaleReturn } from './entities/pos-sale-return.entity';
import { PosOfflineNumber } from './entities/pos-offline-number.entity';

/**
 * The till receipts and return credit notes that carry a number drawn from a range, voided sales
 * included, and the numbers terminals hold for their offline sales.
 */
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
    // A number a terminal holds for offline use is spent from the range though no sale carries it
    // yet; once a sale does, it is counted there and not here.
    const held = await manager
      .getRepository(PosOfflineNumber)
      .createQueryBuilder('held')
      .where('held.organizationId = :organizationId', { organizationId: stretch.organizationId })
      .andWhere('held.posSaleId IS NULL')
      .andWhere('held.fiscalDocumentType = :documentType', { documentType: stretch.documentType })
      .andWhere('held.fiscalSeries = :series', { series: stretch.series })
      .andWhere('held.fiscalSequence BETWEEN :from AND :to', { from: stretch.from, to: stretch.to })
      .getCount();
    return sales + returns + held;
  }
}
