import { addDocumentToAgingRow, emptyAgingRow } from './aging-report';
import { nextDueDateOf, openInstallmentsOf, splitOverInstallments } from './open-installments';

/**
 * Where what is still owed sits on a document's schedule (ARQ-11). Every reader of open documents —
 * the ageing, collections, the overview, the overdue digest — goes through these, so a 50/50
 * invoice is two dates everywhere and not the last one.
 */
describe('open installments', () => {
  const fiftyFifty = {
    issueDate: '2026-02-01',
    dueDate: '2026-04-02',
    paymentSchedule: [
      { dueDate: '2026-03-03', percentage: 50, amount: 500 },
      { dueDate: '2026-04-02', percentage: 50, amount: 500 },
    ],
  };

  it('splits an unpaid document over its installments', () => {
    expect(openInstallmentsOf({ ...fiftyFifty, balance: 1000 })).toEqual([
      { dueDate: '2026-03-03', share: 0.5 },
      { dueDate: '2026-04-02', share: 0.5 },
    ]);
  });

  it('lets payments settle the earliest installment first', () => {
    expect(splitOverInstallments(700, openInstallmentsOf({ ...fiftyFifty, balance: 700 }))).toEqual([
      { dueDate: '2026-03-03', amount: 200 },
      { dueDate: '2026-04-02', amount: 500 },
    ]);
    expect(openInstallmentsOf({ ...fiftyFifty, balance: 400 })).toEqual([{ dueDate: '2026-04-02', share: 1 }]);
    expect(nextDueDateOf({ ...fiftyFifty, balance: 700 })).toBe('2026-03-03');
    expect(nextDueDateOf({ ...fiftyFifty, balance: 400 })).toBe('2026-04-02');
  });

  it('reads a document issued before terms as one installment on its due date', () => {
    expect(openInstallmentsOf({ issueDate: '2026-02-01', dueDate: '2026-03-03', paymentSchedule: null, balance: 80 })).toEqual([
      { dueDate: '2026-03-03', share: 1 },
    ]);
  });

  it('splits an amount in another currency to the cent, the rounding on the last part', () => {
    const parts = splitOverInstallments(100, [
      { dueDate: '2026-01-01', share: 1 / 3 },
      { dueDate: '2026-02-01', share: 1 / 3 },
      { dueDate: '2026-03-01', share: 1 / 3 },
    ]);
    expect(parts.map((p) => p.amount)).toEqual([33.33, 33.33, 33.34]);
  });

  it('ages each installment in the rung of its own due date', () => {
    // On 15 April the first half is 43 days late and the second 13: 31-60 and 1-30.
    const row = emptyAgingRow('c-1', 'Cliente');
    addDocumentToAgingRow(row, { ...fiftyFifty, balance: 1000 }, 2000, '2026-04-15');
    expect(row.current).toBe(0);
    expect(row.buckets.map((b) => [b.label, b.amount])).toEqual([
      ['1-30', 1000],
      ['31-60', 1000],
      ['61-90', 0],
      ['90+', 0],
    ]);
    expect(row.total).toBe(2000);

    // Before: the whole balance against the last due date, all of it in 1-30 — or all current a
    // day before the second half fell due, with half the invoice a month late.
    const early = emptyAgingRow('c-1', 'Cliente');
    addDocumentToAgingRow(early, { ...fiftyFifty, balance: 1000 }, 1000, '2026-04-01');
    expect(early.current).toBe(500);
    expect(early.buckets[0].amount).toBe(500);
  });
});
