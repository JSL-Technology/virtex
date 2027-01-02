import { outstandingInstallments, type OutstandingInstallment, type PaymentScheduleLine } from '@virtex/shared/types';
import { roundAmount, sumAmounts } from '../../common/money';
import { toIsoDate } from '../../common/dates';

/** What every reader of open documents needs to place what is owed on the calendar. */
export interface ScheduledDocument {
  dueDate: Date | string | null;
  issueDate?: Date | string | null;
  /** The installments as issued (ARQ-11); null on documents issued before terms. */
  paymentSchedule?: readonly PaymentScheduleLine[] | null;
  /** Still owed, in the document's currency. */
  balance: number | string;
}

/**
 * Where a document's unpaid balance sits on its schedule (ARQ-11): one part per installment still
 * owed, with the date it fell or falls due and its share of the balance.
 *
 * The ageing, collections, the overview, the overdue notices and the cash-flow plan all used to
 * read `dueDate` alone — so a 50/50 invoice whose first half was a month late showed as current
 * until the second half fell due. They read this instead. The schedule's own amounts are the base
 * (an invoice's installments split what the customer pays, its total less withholding), and
 * payments settle the earliest installment first.
 */
export function openInstallmentsOf(document: ScheduledDocument): OutstandingInstallment[] {
  const balance = Number(document.balance);
  const schedule = document.paymentSchedule?.length ? document.paymentSchedule : null;
  const base = schedule ? sumAmounts(schedule.map((line) => Number(line.amount))) : balance;
  const fallback = toIsoDate(document.dueDate ?? document.issueDate ?? null);
  return outstandingInstallments(schedule, fallback, base, balance);
}

/** The date days overdue are counted from: the earliest installment still owed. */
export function nextDueDateOf(document: ScheduledDocument): string {
  return openInstallmentsOf(document)[0].dueDate;
}

/**
 * `amount` — the balance, in whatever currency the caller holds it — split over the open
 * installments, to the cent, with the rounding left on the last part so the parts add up exactly.
 */
export function splitOverInstallments(
  amount: number,
  installments: readonly OutstandingInstallment[],
): Array<{ dueDate: string; amount: number }> {
  let left = amount;
  return installments.map((part, index) => {
    const piece = index === installments.length - 1 ? roundAmount(left) : roundAmount(amount * part.share);
    left = roundAmount(left - piece);
    return { dueDate: part.dueDate, amount: piece };
  });
}
