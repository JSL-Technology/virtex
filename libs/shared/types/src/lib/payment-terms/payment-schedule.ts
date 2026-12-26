import { allocate, fromCents, roundToCurrency, toCents } from '../money/money';

/**
 * Payment terms: when a document has to be paid, in how many parts (ARQ-11).
 *
 * A term used to be a number of days on the customer, another on the supplier, a third on the
 * company, and a sentence ("Neto 30", "2/10 neto 30") beside them that nothing read. «50 % on
 * order, the rest at 30 days» could not be said at all. A term is now a master record of the
 * company with one or more instalments, and this file is the one arithmetic every side uses — the
 * invoice form that shows the schedule, the API that stores it on the document, the ageing that
 * reads it — so the date on the screen, on the document and in the report cannot disagree.
 */

/** One part of a term: a share of the total, due a number of days after the issue date. */
export interface PaymentTermInstallment {
  /** Percentage of the document's total, (0, 100]. The installments of a term sum to exactly 100. */
  percentage: number;
  /** Days after the issue date, 0 = on the issue date. */
  dueDays: number;
}

/**
 * A discount for paying early: «2/10 neto 30» is 2 % off if paid within 10 days. Stored on the term
 * and offered on the document; taking it is a decision of whoever records the payment.
 */
export interface EarlyPaymentDiscount {
  percentage: number;
  withinDays: number;
}

/** What the arithmetic needs from a term. */
export interface PaymentTermDefinition {
  installments: readonly PaymentTermInstallment[];
  earlyPaymentDiscount?: EarlyPaymentDiscount | null;
}

/** The discount as it applies to one document: the rate, and the last day it may be taken. */
export interface EarlyPaymentDiscountOffer {
  percentage: number;
  /** `YYYY-MM-DD`. */
  until: string;
}

/** One line of a document's schedule, as stored on the document. */
export interface PaymentScheduleLine {
  /** `YYYY-MM-DD`. */
  dueDate: string;
  percentage: number;
  /** In the document's currency; the lines sum to the document's total exactly. */
  amount: number;
}

/** The largest credit period a term may give: ten years, a guard against a typo of an extra zero. */
export const MAX_PAYMENT_TERM_DAYS = 3650;
/** How many parts one term may have. */
export const MAX_PAYMENT_TERM_INSTALLMENTS = 24;

/** The ways a term can be malformed, as i18n keys under `payment_terms.*`. */
export type PaymentTermProblem =
  | 'payment_terms.installments_required'
  | 'payment_terms.too_many_installments'
  | 'payment_terms.installment_percentage_invalid'
  | 'payment_terms.installment_days_invalid'
  | 'payment_terms.installments_out_of_order'
  | 'payment_terms.percentages_must_total_100'
  | 'payment_terms.discount_invalid';

/**
 * Why a term cannot be used, or null when it can.
 *
 * Installments are ordered by due days, strictly: two parts due the same day are one part. The
 * percentages are compared in hundredths of a percent, the precision the database stores, so a
 * term of three thirds (33.33 + 33.33 + 33.34) adds up and one of 33.33 × 3 does not.
 */
export function paymentTermProblem(term: PaymentTermDefinition): PaymentTermProblem | null {
  const parts = term.installments;
  if (parts.length === 0) return 'payment_terms.installments_required';
  if (parts.length > MAX_PAYMENT_TERM_INSTALLMENTS) return 'payment_terms.too_many_installments';
  for (let i = 0; i < parts.length; i++) {
    const { percentage, dueDays } = parts[i];
    if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100 || !inHundredths(percentage)) {
      return 'payment_terms.installment_percentage_invalid';
    }
    if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > MAX_PAYMENT_TERM_DAYS) {
      return 'payment_terms.installment_days_invalid';
    }
    if (i > 0 && dueDays <= parts[i - 1].dueDays) return 'payment_terms.installments_out_of_order';
  }
  if (installmentsPercentageTotal(parts) !== 100) return 'payment_terms.percentages_must_total_100';
  const discount = term.earlyPaymentDiscount;
  if (discount) {
    const { percentage, withinDays } = discount;
    const okRate = Number.isFinite(percentage) && percentage > 0 && percentage < 100 && inHundredths(percentage);
    // Early means before the first installment falls due: a discount for paying on the due date
    // or later is a different price, not a discount for paying early.
    const okDays = Number.isInteger(withinDays) && withinDays >= 0 && withinDays < parts[0].dueDays;
    if (!okRate || !okDays) return 'payment_terms.discount_invalid';
  }
  return null;
}

/**
 * The installments' percentages added up as `paymentTermProblem` adds them: in hundredths of a
 * percent, each read on its decimal value, so 33.33 + 33.33 + 33.34 is 100 and not 100.00000000000001.
 * A form shows it beside the rule, computed the same way. One that is not a percentage yet (not a
 * number, or outside 0–100) adds nothing: the rule refuses it on its own.
 */
export function installmentsPercentageTotal(installments: ReadonlyArray<Pick<PaymentTermInstallment, 'percentage'>>): number {
  let hundredths = 0;
  for (const { percentage } of installments) {
    if (Number.isFinite(percentage) && percentage > 0 && percentage <= 100) hundredths += toCents(percentage, 2);
  }
  return fromCents(hundredths, 2);
}

/** What is left to reach 100 % after `installments`, exactly in hundredths; never below zero. */
export function installmentsPercentageLeft(installments: ReadonlyArray<Pick<PaymentTermInstallment, 'percentage'>>): number {
  return fromCents(Math.max(0, 10_000 - toCents(installmentsPercentageTotal(installments), 2)), 2);
}

/** The early-payment discount a document issued on `issueDate` under `term` offers, if any. */
export function earlyPaymentDiscountOffer(term: PaymentTermDefinition, issueDate: string): EarlyPaymentDiscountOffer | null {
  const discount = term.earlyPaymentDiscount;
  return discount ? { percentage: discount.percentage, until: addDaysToIsoDate(issueDate, discount.withinDays) } : null;
}

/**
 * Whether a percentage has at most two decimals, decided on its decimal reading and not on a binary
 * product (33.34 × 100 is 3333.9999… in floating point): `toCents` reads the number exactly, so the
 * percentage is in hundredths when the hundredths it rounds to give back the same number.
 */
function inHundredths(percentage: number): boolean {
  return fromCents(toCents(percentage, 2), 2) === percentage;
}

/** `YYYY-MM-DD` plus whole days, in calendar terms (no time zone can move it). */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  const date = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The schedule a term gives a document: one line per installment, the amounts summing to the total
 * exactly in the currency's minor units (largest remainder, as every other split in the product).
 *
 * Throws on a malformed term: a term reaches here only after `paymentTermProblem` accepted it, so
 * a bad one is a bug, not an input.
 */
export function paymentSchedule(
  term: PaymentTermDefinition,
  issueDate: string,
  total: number,
  currencyCode: string,
): PaymentScheduleLine[] {
  const problem = paymentTermProblem(term);
  if (problem) throw new Error(`Malformed payment term: ${problem}`);
  const amounts = allocate(roundToCurrency(total, currencyCode), term.installments.map((part) => part.percentage), currencyCode);
  return term.installments.map((part, index) => ({
    dueDate: addDaysToIsoDate(issueDate, part.dueDays),
    percentage: part.percentage,
    amount: amounts[index],
  }));
}

/** A document with no term: everything due on one date. */
export function singleDueSchedule(dueDate: string, total: number, currencyCode: string): PaymentScheduleLine[] {
  return [{ dueDate: dueDate.slice(0, 10), percentage: 100, amount: roundToCurrency(total, currencyCode) }];
}

/** The date by which the whole document is due: its last installment. */
export function finalDueDate(schedule: readonly PaymentScheduleLine[]): string {
  return schedule[schedule.length - 1].dueDate;
}

/** The days of credit a term gives in all: those of its last installment. */
export function termCreditDays(term: PaymentTermDefinition): number {
  return term.installments[term.installments.length - 1]?.dueDays ?? 0;
}

/** A share of what is still owed, and when that share fell or falls due. */
export interface OutstandingInstallment {
  dueDate: string;
  /** Share of the outstanding balance, in (0, 1]; the shares of a document sum to 1. */
  share: number;
}

/**
 * Where the unpaid balance of a document sits on its schedule.
 *
 * Payments settle the earliest installment first — what a customer pays goes against what fell
 * due first, as every collections practice and the ageing standard assume. So what is still owed
 * is the LAST part of the schedule: walk it from the end, taking each installment's share of the
 * total until the outstanding fraction is used up. The result is expressed as shares of the
 * balance, not amounts, so a caller that holds the balance in another currency (the ageing
 * converts it to the books') splits that figure without a second conversion.
 *
 * `balance` and `total` are in the document's currency. A document with no schedule (stored before
 * ARQ-11) is one installment on its due date.
 */
export function outstandingInstallments(
  schedule: readonly Pick<PaymentScheduleLine, 'dueDate' | 'percentage'>[] | null | undefined,
  fallbackDueDate: string,
  total: number,
  balance: number,
): OutstandingInstallment[] {
  const lines = schedule && schedule.length > 0 ? schedule : [{ dueDate: fallbackDueDate, percentage: 100 }];
  if (!(balance > 0) || !(total > 0) || lines.length === 1) {
    return [{ dueDate: (lines[lines.length - 1].dueDate ?? fallbackDueDate).slice(0, 10), share: 1 }];
  }
  let remaining = Math.min(1, balance / total);
  const owed = remaining;
  const parts: OutstandingInstallment[] = [];
  for (let i = lines.length - 1; i >= 0 && remaining > 1e-12; i--) {
    const take = Math.min(lines[i].percentage / 100, remaining);
    parts.unshift({ dueDate: lines[i].dueDate.slice(0, 10), share: take / owed });
    remaining -= take;
  }
  return parts;
}

/**
 * The date the next part of what is owed falls (or fell) due: the earliest outstanding installment.
 * This is the date collections and the overdue notices count days from — a document whose deposit
 * is unpaid is overdue from the deposit's date, not from the last installment's.
 */
export function nextDueDate(
  schedule: readonly Pick<PaymentScheduleLine, 'dueDate' | 'percentage'>[] | null | undefined,
  fallbackDueDate: string,
  total: number,
  balance: number,
): string {
  return outstandingInstallments(schedule, fallbackDueDate, total, balance)[0].dueDate;
}
