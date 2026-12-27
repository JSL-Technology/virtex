import { Injectable, OnModuleInit } from '@nestjs/common';
import { OWED_INVOICE_STATUSES } from '@virtex/shared/types';

import { OwedRegistry } from '../../contracts/owed/owed.contract';
import { OwedDocuments } from '../../shared/database/owed-documents';
import type { InvoiceStatus } from '../entities/invoice.entity';

/** Named here so that a status renamed in the entity does not compile until the shared list says it too. */
const OWED: readonly `${InvoiceStatus}`[] = OWED_INVOICE_STATUSES;

/** What customers owe: invoices and debit notes. A credit note is not owed, it reduces what is. */
export const RECEIVABLES = new OwedDocuments('invoices', OWED, 'customer_id');

/** For whoever may not know this module: see `OwedRegistry`. */
@Injectable()
export class ReceivablesSource implements OnModuleInit {
  constructor(private readonly owed: OwedRegistry) {}

  onModuleInit(): void {
    this.owed.register('receivables', RECEIVABLES);
  }
}
