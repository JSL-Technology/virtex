import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Customer } from './entities/customer.entity';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { NotFoundError } from '../i18n/localized.exception';
import { RECEIVABLES } from '../invoices/contracts/receivables.contract';
import { loadBranchScope } from '../organizations/contracts/branch.contract';
import { organizationTimeZoneOf, organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { PartnerStatement, buildPartnerStatement } from '../shared/statements/partner-statement';
import { StatementQueryDto } from '../shared/statements/statement-query.dto';

/**
 * A customer's statement of account (audit H-17): every issued invoice and debit note, credit note
 * and receipt — and the undoing of each, on the day it was undone — with the balance after each.
 * What the customer owes on any date, and why.
 */
@Injectable()
export class CustomerStatementService {
  constructor(private readonly dataSource: DataSource) {}

  async statement(
    organizationId: string,
    customerId: string,
    query: StatementQueryDto,
    actorUserId: string | null,
  ): Promise<PartnerStatement> {
    const manager = this.dataSource.manager;
    const customer = await manager.findOne(Customer, { where: { id: customerId, organizationId } });
    if (!customer) throw new NotFoundError('customers.customer_not_found');
    const scope = await loadBranchScope(manager, organizationId, actorUserId);
    const today = await organizationToday(manager, organizationId);

    const statement = await buildPartnerStatement(manager, {
      organizationId,
      partnerId: customerId,
      movementsSql: RECEIVABLES.statementLinesSql(),
      params: [await organizationTimeZoneOf(manager, organizationId), scope.allowed],
      from: (query.from ?? `${today.slice(0, 4)}-01-01`).slice(0, 10),
      to: (query.to ?? today).slice(0, 10),
      currencyCode: query.currency ?? null,
      baseCurrency: await organizationBaseCurrency(manager, organizationId),
    });
    return { ...statement, partnerName: customer.companyName };
  }
}
