import { netTenders } from './tenders';

describe('netTenders', () => {
  it('takes the change out of the cash, whatever else paid for the sale', () => {
    expect(netTenders([{ method: 'card', amount: 100 }, { method: 'cash', amount: 50 }], 16.36)).toEqual([
      { method: 'card', amount: 100 },
      { method: 'cash', amount: 33.64 },
    ]);
  });

  it('adds up what one method paid in parts, in cents, in the order it first appears', () => {
    expect(netTenders([{ method: 'cash', amount: 0.1 }, { method: 'card', amount: 5 }, { method: 'cash', amount: 0.2 }], 0)).toEqual([
      { method: 'cash', amount: 0.3 },
      { method: 'card', amount: 5 },
    ]);
  });

  it('leaves out what ended at nothing', () => {
    expect(netTenders([{ method: 'cash', amount: 20 }, { method: 'card', amount: 100 }], 20)).toEqual([{ method: 'card', amount: 100 }]);
    expect(netTenders([], 0)).toEqual([]);
  });
});
