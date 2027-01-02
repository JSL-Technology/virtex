import {
  cashSuggestions,
  changeDue,
  paymentError,
  startTender,
  stillOwed,
  tenders,
} from './payment';

const DOP = 'DOP';

describe('payment', () => {
  it('cash: change out of what was handed over', () => {
    const draft = { ...startTender(453.3, DOP), cash: 500 };
    expect(changeDue(draft, 453.3, DOP)).toBe(46.7);
    expect(paymentError(draft, 453.3, DOP)).toBeNull();
    expect(tenders(draft, 453.3, DOP)).toEqual([{ method: 'cash', amount: 500 }]);
  });

  it('cash short of the total cannot be taken', () => {
    const draft = { ...startTender(100, DOP), cash: 80 };
    expect(stillOwed(draft, 100, DOP)).toBe(20);
    expect(paymentError(draft, 100, DOP)).toBe('pos.pay.not_enough');
  });

  it('card and transfer are charged for the exact total, with the reference', () => {
    expect(
      tenders(
        { method: 'card', cash: null, card: null, reference: ' 0042 ' },
        99.99,
        DOP,
      ),
    ).toEqual([{ method: 'card', amount: 99.99, reference: '0042' }]);
    expect(
      changeDue(
        { method: 'transfer', cash: 999, card: null, reference: '' },
        50,
        DOP,
      ),
    ).toBe(0);
  });

  it('mixed: card part plus cash part; only the cash can produce change', () => {
    const draft = {
      method: 'mixed' as const,
      card: 60,
      cash: 50,
      reference: '',
    };
    expect(changeDue(draft, 100, DOP)).toBe(10);
    expect(tenders(draft, 100, DOP)).toEqual([
      { method: 'card', amount: 60, reference: undefined },
      { method: 'cash', amount: 50 },
    ]);
    expect(paymentError({ ...draft, card: 120 }, 100, DOP)).toBe(
      'pos.pay.card_exceeds_total',
    );
  });

  it('suggests the exact amount and the next round notes, smallest first', () => {
    expect(cashSuggestions(453.3, DOP)).toEqual([453.3, 454, 455, 460, 500]);
    expect(cashSuggestions(0, DOP)).toEqual([]);
  });

  it("rounds in the till's currency: a currency without minor units takes and returns whole units (ARQ-05)", () => {
    const draft = { ...startTender(1184.4, 'CLP'), cash: 2000.6 };
    expect(draft.cash).toBe(2000.6);
    expect(startTender(1184.4, 'CLP').cash).toBe(1184);
    expect(tenders(draft, 1184, 'CLP')).toEqual([{ method: 'cash', amount: 2001 }]);
    expect(changeDue(draft, 1184, 'CLP')).toBe(817);
  });
});
