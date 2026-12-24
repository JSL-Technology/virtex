import { Injectable, OnModuleInit } from '@nestjs/common';
import { ClosingBlocker, ClosingBlockerProvider, ClosingPeriodQuery } from '../contracts/closing-blockers/closing-blocker.contract';
import { ClosingBlockerRegistry } from '../contracts/closing-blockers/closing-blocker.registry';
import { tieOutBlocker } from '../shared/statements/tie-out-blocker';
import { CustomerStatementService } from './customer-statement.service';

/** What receivables brings to the period's close: whether its documents tie to the ledger (C-08). */
@Injectable()
export class ReceivablesClosingBlockersProvider implements ClosingBlockerProvider, OnModuleInit {
  readonly providerName = 'customers';

  constructor(
    private readonly statements: CustomerStatementService,
    private readonly registry: ClosingBlockerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async blockersFor(period: ClosingPeriodQuery): Promise<readonly ClosingBlocker[]> {
    return tieOutBlocker('customer', await this.statements.tieOut(period.organizationId, period.endDate));
  }
}
