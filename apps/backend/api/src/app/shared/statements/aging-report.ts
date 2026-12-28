import { daysBetween } from '@virtex/shared/formats';
import type { AgingBucket, AgingReport, AgingRow } from '@virtex/shared/types';

import { roundAmount, sumAmounts } from '../../common/money';

export type { AgingBucket, AgingReport, AgingRow };

/**
 * The arithmetic of the ageing report, for receivables and payables alike: the ladder, and which
 * rung an amount falls in. The report itself is put together in `aging-on.ts`.
 */

/** The standard ageing ladder. Days past due, oldest bucket open-ended. */
export const AGING_BUCKETS: ReadonlyArray<Readonly<Omit<AgingBucket, 'amount'>>> = [
  { label: '1-30', from: 1, to: 30 },
  { label: '31-60', from: 31, to: 60 },
  { label: '61-90', from: 61, to: 90 },
  { label: '90+', from: 91, to: null },
];

/** Whole days from a document's due date to the cut-off, both calendar dates (`YYYY-MM-DD`). */
export function daysPastDue(dueDate: string, asOfDate: string): number {
  return daysBetween(dueDate, asOfDate);
}

/** A party's row with every rung at zero. */
export function emptyAgingRow(partyId: string, partyName: string): AgingRow {
  return {
    partyId,
    partyName,
    current: 0,
    buckets: AGING_BUCKETS.map((bucket) => ({ ...bucket, amount: 0 })),
    total: 0,
    inFavour: 0,
  };
}

/**
 * Adds an amount to a row: to `current` while not yet due, otherwise to the rung its age falls in.
 * Below zero it is owed the other way, which no day makes overdue.
 */
export function addToAgingRow(row: AgingRow, daysOverdue: number, amount: number): void {
  if (amount < 0) {
    row.inFavour = roundAmount(row.inFavour - amount);
    return;
  }
  if (daysOverdue <= 0) {
    row.current = roundAmount(row.current + amount);
  } else {
    const bucket =
      row.buckets.find(
        (candidate) => daysOverdue >= candidate.from && (candidate.to === null || daysOverdue <= candidate.to),
      ) ?? row.buckets[row.buckets.length - 1];
    bucket.amount = roundAmount(bucket.amount + amount);
  }
  row.total = roundAmount(row.total + amount);
}

/** The rows largest first, and the totals line summed over them. */
export function agingRowsAndTotals(rows: Iterable<AgingRow>): Pick<AgingReport, 'rows' | 'totals'> {
  const sorted = [...rows].sort((a, b) => b.total - a.total);
  return {
    rows: sorted,
    totals: {
      current: sumAmounts(sorted.map((row) => row.current)),
      buckets: AGING_BUCKETS.map((bucket, index) => ({
        ...bucket,
        amount: sumAmounts(sorted.map((row) => row.buckets[index].amount)),
      })),
      total: sumAmounts(sorted.map((row) => row.total)),
      inFavour: sumAmounts(sorted.map((row) => row.inFavour)),
    },
  };
}
