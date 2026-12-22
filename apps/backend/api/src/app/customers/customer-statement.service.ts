import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Customer } from './entities/customer.entity';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { PartyTieOut, partyEntriesSql, partyTieOut } from '../contracts/accounting/party-ledger.contract';
import { ForbiddenError, NotFoundError } from '../i18n/localized.exception';
import { loadBranchScope } from '../organizations/contracts/branch.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { PartnerStatement, branchPredicate, buildPartnerStatement } from '../shared/statements/partner-statement';
import { StatementQueryDto } from '../shared/statements/statement-query.dto';

/**
 * What the customers' own documents make them owe, one row per document or undoing of one, with `$1`
 * for the organisation. Issued documents only: a draft, or one voided before it was issued, never
 * reached the ledger.
 */
export function customerDocumentsSql(branchSql = ''): string {
  const applied = `(SELECT COALESCE(SUM(l.amount), 0) FROM customer_payment_lines l WHERE l.payment_id = p.id) + unapplied_amount - advance_applied_amount`;
  return `
      SELECT "issueDate" AS date,
             CASE type WHEN 'CREDIT_NOTE' THEN 'credit_note' WHEN 'DEBIT_NOTE' THEN 'debit_note' ELSE 'invoice' END AS kind,
             id AS document_id,
             COALESCE(fiscal_number, "invoiceNumber") AS reference,
             CASE type WHEN 'CREDIT_NOTE' THEN -1 ELSE 1 END * COALESCE(net_receivable, total) AS amount,
             currency_code, customer_id AS party_id
        FROM invoices
       WHERE organization_id = $1 AND journal_entry_id IS NOT NULL${branchSql}
      UNION ALL
      SELECT payment_date, 'receipt', id, receipt_number, -(${applied}), currency_code, customer_id
        FROM customer_payments p
       WHERE organization_id = $1${branchSql}
      UNION ALL
      SELECT COALESCE((SELECT je.date FROM journal_entries je WHERE je.id = p.reversal_journal_entry_id),
                      (voided_at AT TIME ZONE 'UTC')::date),
             'receipt_void', id, receipt_number, ${applied}, currency_code, customer_id
        FROM customer_payments p
       WHERE organization_id = $1 AND status = 'VOID'${branchSql}`;
}

/**
 * A customer's statement of account (audit H-17): every issued invoice and debit note, credit
 * note and receipt — and each receipt's reversal, on the day it was voided — with the balance
 * after each, and what the ledger holds of the customer that none of them states (C-08): an
 * opening balance, an adjustment. What the customer owes on any date, and why.
 */
@Injectable()
export class CustomerStatementService {
  constructor(private readonly dataSource: DataSource) {}

  async statement(
    organizationId: string,
    customerId: string,
    query: StatementQueryDto,
    actorUserId: string | null,
  ): Promise<PartnerStatement & { partnerName: string }> {
    const manager = this.dataSource.manager;
    const customer = await manager.findOne(Customer, { where: { id: customerId, organizationId } });
    if (!customer) throw new NotFoundError('customers.customer_not_found');
    const scope = await loadBranchScope(manager, organizationId, actorUserId);
    const branch = branchPredicate(scope.allowed, 3);
    const today = await organizationToday(manager, organizationId);

    // An entry of the ledger belongs to no branch: only whoever sees the whole company sees them.
    const movementsSql = scope.allowed
      ? customerDocumentsSql(branch.sql)
      : `${customerDocumentsSql()} UNION ALL SELECT date, kind, document_id, reference, amount, currency_code, party_id FROM (${partyEntriesSql('customer')}) entries`;

    const statement = await buildPartnerStatement(manager, {
      organizationId,
      partnerId: customerId,
      movementsSql: `SELECT * FROM (${movementsSql}) movements WHERE party_id = $2`,
      params: branch.params,
      from: (query.from ?? `${today.slice(0, 4)}-01-01`).slice(0, 10),
      to: (query.to ?? today).slice(0, 10),
      currencyCode: query.currency ?? null,
      baseCurrency: await organizationBaseCurrency(manager, organizationId),
    });
    return { ...statement, partnerName: customer.companyName };
  }

  /** The receivables subledger against its control accounts on a date (C-08). */
  tieOut(organizationId: string, asOf: string): Promise<PartyTieOut> {
    return partyTieOut(this.dataSource.manager, organizationId, 'customer', customerDocumentsSql(), asOf);
  }

  /** The same for a reader: a total of the whole company, so not for whoever sees only some branches. */
  async companyTieOut(organizationId: string, asOf: string | undefined, actorUserId: string): Promise<PartyTieOut> {
    const manager = this.dataSource.manager;
    const scope = await loadBranchScope(manager, organizationId, actorUserId);
    if (scope.allowed) throw new ForbiddenError('organizations.branches.outside_your_scope');
    return this.tieOut(organizationId, asOf ?? (await organizationToday(manager, organizationId)));
  }
}
