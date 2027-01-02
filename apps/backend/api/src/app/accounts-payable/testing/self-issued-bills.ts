import type { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import type { AfterCommit } from '../../contracts/transactions/after-commit.contract';
import { IssuedFiscalNumbersRegistry } from '../../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { SelfIssuedPurchaseRegistry } from '../../contracts/fiscal-records/self-issued-purchase.contract';
import { SelfIssuedBillsService } from '../self-issued-bills.service';

/**
 * The bills' side of the documents the company issues itself, for a suite that is not about them:
 * no issuer registered, so a bill that asks for one is refused and every other bill is untouched.
 */
export function selfIssuedBills(db: TenantUnitOfWork, afterCommit: AfterCommit = { runAfterCommit: async (_manager, _describe, run) => void (await run()) }): SelfIssuedBillsService {
  return new SelfIssuedBillsService(db, new SelfIssuedPurchaseRegistry(), new IssuedFiscalNumbersRegistry(), afterCommit);
}
