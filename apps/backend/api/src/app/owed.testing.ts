import { PayablesSource } from './accounts-payable/contracts/payables.contract';
import { OwedRegistry } from './contracts/owed/owed.contract';
import { ReceivablesSource } from './invoices/contracts/receivables.contract';

/** What is owed as the application puts it together, for a test over the database. */
export function testOwed(): OwedRegistry {
  const owed = new OwedRegistry();
  new ReceivablesSource(owed).onModuleInit();
  new PayablesSource(owed).onModuleInit();
  return owed;
}
