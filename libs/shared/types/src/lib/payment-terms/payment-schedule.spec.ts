import { addDaysToIsoDate } from '../calendar/iso-calendar';
import {
  earlyPaymentDiscountOffer,
  finalDueDate,
  nextDueDate,
  outstandingInstallments,
  paymentSchedule,
  paymentTermProblem,
  singleDueSchedule,
} from './payment-schedule';

const net30 = { installments: [{ percentage: 100, dueDays: 30 }] };
const deposit = { installments: [{ percentage: 50, dueDays: 0 }, { percentage: 50, dueDays: 30 }] };
const thirds = { installments: [{ percentage: 33.33, dueDays: 30 }, { percentage: 33.33, dueDays: 60 }, { percentage: 33.34, dueDays: 90 }] };

describe('payment terms (ARQ-11)', () => {
  describe('validation', () => {
    it('accepts a single term, a deposit term and three thirds', () => {
      expect(paymentTermProblem(net30)).toBeNull();
      expect(paymentTermProblem(deposit)).toBeNull();
      expect(paymentTermProblem(thirds)).toBeNull();
    });

    it('refuses what cannot be a term', () => {
      expect(paymentTermProblem({ installments: [] })).toBe('payment_terms.installments_required');
      expect(paymentTermProblem({ installments: [{ percentage: 33.33, dueDays: 0 }, { percentage: 33.33, dueDays: 30 }, { percentage: 33.33, dueDays: 60 }] }))
        .toBe('payment_terms.percentages_must_total_100');
      expect(paymentTermProblem({ installments: [{ percentage: 50, dueDays: 30 }, { percentage: 50, dueDays: 30 }] }))
        .toBe('payment_terms.installments_out_of_order');
      expect(paymentTermProblem({ installments: [{ percentage: 100.001, dueDays: 0 }] })).toBe('payment_terms.installment_percentage_invalid');
      expect(paymentTermProblem({ installments: [{ percentage: 100, dueDays: -1 }] })).toBe('payment_terms.installment_days_invalid');
      expect(paymentTermProblem({ installments: [{ percentage: 100, dueDays: 1.5 }] })).toBe('payment_terms.installment_days_invalid');
    });

    it('an early-payment discount must come before the first installment', () => {
      expect(paymentTermProblem({ ...net30, earlyPaymentDiscount: { percentage: 2, withinDays: 10 } })).toBeNull();
      expect(paymentTermProblem({ ...net30, earlyPaymentDiscount: { percentage: 2, withinDays: 30 } })).toBe('payment_terms.discount_invalid');
      expect(paymentTermProblem({ ...net30, earlyPaymentDiscount: { percentage: 0, withinDays: 10 } })).toBe('payment_terms.discount_invalid');
    });
  });

  describe('schedule', () => {
    it('dates each installment from the issue date, across month and year ends', () => {
      expect(addDaysToIsoDate('2026-12-15', 30)).toBe('2027-01-14');
      expect(addDaysToIsoDate('2028-02-28', 1)).toBe('2028-02-29');
      expect(paymentSchedule(deposit, '2026-12-09', 1000, 'DOP')).toEqual([
        { dueDate: '2026-12-09', percentage: 50, amount: 500 },
        { dueDate: '2027-01-08', percentage: 50, amount: 500 },
      ]);
    });

    it('splits the total exactly in the currency’s minor units', () => {
      const lines = paymentSchedule(thirds, '2026-12-09', 100, 'USD');
      expect(lines.map((l) => l.amount)).toEqual([33.33, 33.33, 33.34]);
      const yen = paymentSchedule(thirds, '2026-12-09', 1000, 'JPY');
      expect(yen.reduce((s, l) => s + l.amount, 0)).toBe(1000);
      expect(yen.every((l) => Number.isInteger(l.amount))).toBe(true);
      expect(finalDueDate(lines)).toBe('2027-03-09');
    });

    it('a document with no term is one installment', () => {
      expect(singleDueSchedule('2027-01-08', 10.005, 'USD')).toEqual([{ dueDate: '2027-01-08', percentage: 100, amount: 10.01 }]);
    });

    it('the discount offer runs from the issue date', () => {
      expect(earlyPaymentDiscountOffer({ ...net30, earlyPaymentDiscount: { percentage: 2, withinDays: 10 } }, '2026-12-09'))
        .toEqual({ percentage: 2, until: '2026-12-19' });
      expect(earlyPaymentDiscountOffer(net30, '2026-12-09')).toBeNull();
    });
  });

  describe('what is still owed, and when', () => {
    const schedule = paymentSchedule(deposit, '2026-12-01', 1000, 'DOP');

    it('payments settle the earliest installment first', () => {
      // Nothing paid: half the balance fell due on the 1st, half on the 31st.
      expect(outstandingInstallments(schedule, '2026-12-31', 1000, 1000)).toEqual([
        { dueDate: '2026-12-01', share: 0.5 },
        { dueDate: '2026-12-31', share: 0.5 },
      ]);
      // 300 paid: 200 of the deposit and the whole second half are owed.
      const owed = outstandingInstallments(schedule, '2026-12-31', 1000, 700);
      expect(owed.map((p) => p.dueDate)).toEqual(['2026-12-01', '2026-12-31']);
      expect(owed[0].share * 700).toBeCloseTo(200, 9);
      expect(owed[1].share * 700).toBeCloseTo(500, 9);
      // Deposit paid in full: only the second half remains.
      expect(outstandingInstallments(schedule, '2026-12-31', 1000, 500)).toEqual([{ dueDate: '2026-12-31', share: 1 }]);
    });

    it('the next due date is that of the earliest part still owed', () => {
      expect(nextDueDate(schedule, '2026-12-31', 1000, 1000)).toBe('2026-12-01');
      expect(nextDueDate(schedule, '2026-12-31', 1000, 400)).toBe('2026-12-31');
    });

    it('a document stored before terms existed is one installment on its due date', () => {
      expect(outstandingInstallments(null, '2026-12-31', 1000, 600)).toEqual([{ dueDate: '2026-12-31', share: 1 }]);
    });
  });
});
