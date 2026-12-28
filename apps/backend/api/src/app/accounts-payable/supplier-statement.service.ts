import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { NotFoundError } from '../i18n/localized.exception';
import { loadBranchScope } from '../organizations/contracts/branch.contract';
import { organizationTimeZoneOf, organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { PartnerStatement, buildPartnerStatement } from '../shared/statements/partner-statement';
import { StatementQueryDto } from '../shared/statements/statement-query.dto';
import { PAYABLES } from './contracts/payables.contract';

/**
 * A supplier's statement of account (audit H-17): every posted bill, payment and debit note — and
 * each one's annulment on the day its reversal was booked — with what is owed after each.
 * Positive amounts increase what the company owes the supplier.
 */
@Injectable()
export class SupplierStatementService {
  constructor(private readonly dataSource: DataSource) {}

  async statement(
    organizationId: string,
    supplierId: string,
    query: StatementQueryDto,
    actorUserId: string | null,
  ): Promise<PartnerStatement> {
    const manager = this.dataSource.manager;
    const supplier = await manager.findOne(Supplier, { where: { id: supplierId, organizationId } });
    if (!supplier) throw new NotFoundError('procurement.supplier_not_found');
    const scope = await loadBranchScope(manager, organizationId, actorUserId);
    const today = await organizationToday(manager, organizationId);

    const statement = await buildPartnerStatement(manager, {
      organizationId,
      partnerId: supplierId,
      movementsSql: PAYABLES.statementLinesSql(),
      params: [await organizationTimeZoneOf(manager, organizationId), scope.allowed],
      from: (query.from ?? `${today.slice(0, 4)}-01-01`).slice(0, 10),
      to: (query.to ?? today).slice(0, 10),
      currencyCode: query.currency ?? null,
      baseCurrency: await organizationBaseCurrency(manager, organizationId),
    });
    return { ...statement, partnerName: supplier.name };
  }
}
