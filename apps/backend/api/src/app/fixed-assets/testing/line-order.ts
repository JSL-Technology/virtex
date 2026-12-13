/** A journal line as a spec compares it: the account, the debit, the credit. */
export type LineTuple = readonly [account: string, debit: number, credit: number];

/** A journal line with more to compare than its amounts: a currency, a rate, the account by name. */
export interface LineRecord {
  readonly debit: number;
  readonly credit: number;
}

/**
 * Journal lines in one order, whatever order PostgreSQL returns them in: debits first, the larger
 * first, then credits, the larger first, and lines of the same amounts by everything else they hold.
 *
 * Applied to what a test reads and to what it expects alike, so the two are compared as the same
 * set of lines. Ordering by the amounts alone was not an order: the depreciation charged up to a
 * sale and the gain it brings were both credits of 129.03, came back in whichever order the table
 * was read, and the test passed or failed by chance (`fixed-asset-partial-disposal.spec.ts`).
 */
export function inLineOrder<L extends LineTuple | LineRecord>(lines: readonly L[]): L[] {
  return [...lines].sort(byLine);
}

/** The comparison `inLineOrder` sorts by, for a spec that sorts what it read itself. */
export function byLine(a: LineTuple | LineRecord, b: LineTuple | LineRecord): number {
  const [debitA, creditA] = amountsOf(a);
  const [debitB, creditB] = amountsOf(b);
  return debitB - debitA || creditB - creditA || canonical(a).localeCompare(canonical(b));
}

function amountsOf(line: LineTuple | LineRecord): readonly [number, number] {
  return isTuple(line) ? [line[1], line[2]] : [line.debit, line.credit];
}

function isTuple(line: LineTuple | LineRecord): line is LineTuple {
  return Array.isArray(line);
}

/** The line as text, with an object's keys in one order: an expectation lists them as it likes. */
function canonical(line: LineTuple | LineRecord): string {
  return JSON.stringify(line, (_key, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );
}
