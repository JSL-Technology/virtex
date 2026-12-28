import { Injectable, OnModuleInit } from '@nestjs/common';
import { OWED_BILL_STATUSES, VendorBillStatus } from '@virtex/shared/types';

import { OwedRegistry } from '../../contracts/owed/owed.contract';
import { OwedDocuments } from '../../shared/database/owed-documents';
import { PAYABLE_MOVEMENTS } from './payable-movements';

/** Named here so that a status renamed in the entity does not compile until the shared list says it too. */
const OWED: readonly `${VendorBillStatus}`[] = OWED_BILL_STATUSES;

/** What the company owes its suppliers: posted bills with a balance. */
export const PAYABLES = new OwedDocuments({
  table: 'vendor_bills',
  statuses: OWED,
  party: 'vendor_id',
  parties: { table: 'suppliers', name: 'name' },
  movements: PAYABLE_MOVEMENTS,
  money: 'payment',
});

/** For whoever may not know this module: see `OwedRegistry`. */
@Injectable()
export class PayablesSource implements OnModuleInit {
  constructor(private readonly owed: OwedRegistry) {}

  onModuleInit(): void {
    this.owed.register('payables', PAYABLES);
  }
}
