import { accountFits } from './settings-section.component';

/** The picker offers what the server accepts (organization-settings-sections.service). */
describe('accountFits', () => {
  it('takes only the type a field expects', () => {
    expect(accountFits('ASSET', 'ASSET')).toBe(true);
    expect(accountFits('ASSET', 'EXPENSE')).toBe(false);
    expect(accountFits('EXPENSE', 'REVENUE')).toBe(false);
  });

  it('where a field expects no type, takes either side of the P&L and never the balance sheet (INV-03)', () => {
    expect(accountFits(null, 'EXPENSE')).toBe(true);
    expect(accountFits(null, 'REVENUE')).toBe(true);
    for (const type of ['ASSET', 'LIABILITY', 'EQUITY', null, undefined]) expect(accountFits(null, type)).toBe(false);
  });
});
