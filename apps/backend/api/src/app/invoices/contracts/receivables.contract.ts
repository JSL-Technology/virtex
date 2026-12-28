import { Injectable, OnModuleInit } from '@nestjs/common';
import { OWED_INVOICE_STATUSES, InvoiceStatus } from '@virtex/shared/types';

import { OwedRegistry } from '../../contracts/owed/owed.contract';
import { OwedDocuments } from '../../shared/database/owed-documents';
import { RECEIVABLE_MOVEMENTS } from './receivable-movements';

/** Named here so that a status renamed in the entity does not compile until the shared list says it too. */
const OWED: readonly `${InvoiceStatus}`[] = OWED_INVOICE_STATUSES;

/** What customers owe: invoices and debit notes. A credit note is not owed, it reduces what is. */
export const RECEIVABLES = new OwedDocuments({
  table: 'invoices',
  statuses: OWED,
  party: 'customer_id',
  parties: { table: 'customers', name: 'companyName' },
  movements: RECEIVABLE_MOVEMENTS,
  money: 'receipt',
});

/** For whoever may not know this module: see `OwedRegistry`. */
@Injectable()
export class ReceivablesSource implements OnModuleInit {
  constructor(private readonly owed: OwedRegistry) {}

  onModuleInit(): void {
    this.owed.register('receivables', RECEIVABLES);
  }
}
