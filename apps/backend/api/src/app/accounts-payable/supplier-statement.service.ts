import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { PartyTieOut, partyEntriesSql, partyTieOut } from '../contracts/accounting/party-ledger.contract';
import { ForbiddenError, NotFoundError } from '../i18n/localized.exception';
import { loadBranchScope } from '../organizations/contracts/branch.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { PartnerStatement, branchPredicate, buildPartnerStatement } from '../shared/statements/partner-statement';
import { StatementQueryDto } from '../shared/statements/statement-query.dto';

/**
 * What the suppliers' own documents make the company owe, one row per document or undoing of one,
 * with `$1` for the organisation.
 */
export function supplierDocumentsSql(branchSql = ''): string {
  const reversalDate = (alias: string) =>
    `COALESCE((SELECT je.date FROM journal_entries je WHERE je.id = ${alias}.reversal_journal_entry_id), (${alias}.voided_at AT TIME ZONE 'UTC')::date)`;
  const scoped = (alias: string) => branchSql.replace('branch_id', `${alias}.branch_id`);

  // What a bill made payable: its total less what was withheld from the supplier. A bill is named
  // by the number on the supplier's document — an NCF, a CFDI folio fiscal, an NF-e access key —
  // or, where its market's authority numbers nothing, by the supplier's own invoice number, which
  // used to leave the column empty for every market but one.
  const documentReference = `COALESCE(b.supplier_fiscal_number, b.supplier_invoice_number)`;
  return `
    SELECT b.date, 'bill' AS kind, b.id AS document_id, ${documentReference} AS reference,
           b.total - b.tax_withheld - b.income_tax_withheld AS amount, b.currency_code, b.vendor_id AS party_id
      FROM vendor_bills b
     WHERE b.organization_id = $1 AND b.journal_entry_id IS NOT NULL${scoped('b')}
    UNION ALL
    SELECT ${reversalDate('b')}, 'bill_void', b.id, ${documentReference},
           -(b.total - b.tax_withheld - b.income_tax_withheld), b.currency_code, b.vendor_id
      FROM vendor_bills b
     WHERE b.organization_id = $1 AND b.status = 'VOID'
       AND b.journal_entry_id IS NOT NULL${scoped('b')}
    UNION ALL
    SELECT pb.payment_date, 'payment', pb.id, pb.number, -SUM(vp.amount), b.currency_code, b.vendor_id
      FROM payment_batches pb
      JOIN vendor_payment vp ON vp.payment_batch_id = pb.id
      JOIN vendor_bills b ON b.id = vp.vendor_bill_id
     WHERE pb.organization_id = $1 AND pb.status IN ('PAID', 'VOID')${scoped('pb')}
     GROUP BY pb.id, b.currency_code, b.vendor_id
    UNION ALL
    SELECT ${reversalDate('pb')}, 'payment_void', pb.id, pb.number, SUM(vp.amount), b.currency_code, b.vendor_id
      FROM payment_batches pb
      JOIN vendor_payment vp ON vp.payment_batch_id = pb.id
      JOIN vendor_bills b ON b.id = vp.vendor_bill_id
     WHERE pb.organization_id = $1 AND pb.status = 'VOID'${scoped('pb')}
     GROUP BY pb.id, b.currency_code, b.vendor_id
    UNION ALL
    SELECT n.date, 'vendor_debit_note', n.id, n.number, -n.amount, b.currency_code, b.vendor_id
      FROM vendor_debit_note n
      JOIN vendor_bills b ON b.id = n.vendor_bill_id
     WHERE n.organization_id = $1${scoped('n')}
    UNION ALL
    SELECT ${reversalDate('n')}, 'vendor_debit_note_void', n.id, n.number, n.amount, b.currency_code, b.vendor_id
      FROM vendor_debit_note n
      JOIN vendor_bills b ON b.id = n.vendor_bill_id
     WHERE n.organization_id = $1 AND n.status = 'VOIDED'${scoped('n')}`;
}

/**
 * A supplier's statement of account (audit H-17): every posted bill, payment and debit note — and
 * each one's annulment on the day its reversal was booked — with what is owed after each, and what
 * the ledger holds of the supplier that none of them states (C-08): an opening balance, an adjustment.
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
  ): Promise<PartnerStatement & { partnerName: string }> {
    const manager = this.dataSource.manager;
    const supplier = await manager.findOne(Supplier, { where: { id: supplierId, organizationId } });
    if (!supplier) throw new NotFoundError('procurement.supplier_not_found');
    const scope = await loadBranchScope(manager, organizationId, actorUserId);
    const branch = branchPredicate(scope.allowed, 3);
    const today = await organizationToday(manager, organizationId);
    // An entry of the ledger belongs to no branch: only whoever sees the whole company sees them.
    const movementsSql = scope.allowed
      ? supplierDocumentsSql(branch.sql)
      : `${supplierDocumentsSql()} UNION ALL SELECT date, kind, document_id, reference, amount, currency_code, party_id FROM (${partyEntriesSql('supplier')}) entries`;

    const statement = await buildPartnerStatement(manager, {
      organizationId,
      partnerId: supplierId,
      movementsSql: `SELECT * FROM (${movementsSql}) movements WHERE party_id = $2`,
      params: branch.params,
      from: (query.from ?? `${today.slice(0, 4)}-01-01`).slice(0, 10),
      to: (query.to ?? today).slice(0, 10),
      currencyCode: query.currency ?? null,
      baseCurrency: await organizationBaseCurrency(manager, organizationId),
    });
    return { ...statement, partnerName: supplier.name };
  }

  /** The payables subledger against its control account on a date (C-08). */
  tieOut(organizationId: string, asOf: string): Promise<PartyTieOut> {
    return partyTieOut(this.dataSource.manager, organizationId, 'supplier', supplierDocumentsSql(), asOf);
  }

  /** The same for a reader: a total of the whole company, so not for whoever sees only some branches. */
  async companyTieOut(organizationId: string, asOf: string | undefined, actorUserId: string): Promise<PartyTieOut> {
    const manager = this.dataSource.manager;
    const scope = await loadBranchScope(manager, organizationId, actorUserId);
    if (scope.allowed) throw new ForbiddenError('organizations.branches.outside_your_scope');
    return this.tieOut(organizationId, asOf ?? (await organizationToday(manager, organizationId)));
  }
}
