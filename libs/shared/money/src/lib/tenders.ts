import { roundAmount, sumAmounts } from './money';

/** One way a sale was paid, and how much of it. */
export interface TenderPart<Method extends string = string> {
  method: Method;
  amount: number;
}

/**
 * What each way of paying contributed to a sale, net of the change, which comes out of the cash.
 * In the order each first appears, and without the ones that end at nothing.
 *
 * The till and the server both declare it (the e-CF's `TablaFormasPago`): a document a till signs
 * by itself is rebuilt by the server and compared, so the two must agree to the cent and in order.
 */
export function netTenders<Method extends string>(
  payments: ReadonlyArray<TenderPart<Method>>,
  changeDue: number,
): Array<TenderPart<Method | 'cash'>> {
  const parts = new Map<Method | 'cash', number>();
  for (const { method, amount } of payments) parts.set(method, sumAmounts([parts.get(method) ?? 0, Number(amount)]));
  if (changeDue > 0) parts.set('cash', roundAmount((parts.get('cash') ?? 0) - changeDue));
  return [...parts].filter(([, amount]) => amount > 0).map(([method, amount]) => ({ method, amount }));
}
