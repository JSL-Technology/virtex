import { hasPluralForms, pluralKey } from './key.contract';

describe('pluralKey', () => {
  const has = (...keys: string[]) => (key: string) => keys.includes(key);
  const both = has('bills.due', 'bills.due_one');

  it('says one in the singular, by the rules of each language', () => {
    expect(pluralKey('bills.due', 1, 'es', both)).toBe('bills.due_one');
    expect(pluralKey('bills.due', 2, 'es', both)).toBe('bills.due');
    expect(pluralKey('bills.due', 0, 'es', both)).toBe('bills.due');
    // Written for its reader before it gets here, as a screen does with every figure.
    expect(pluralKey('bills.due', '1', 'es', both)).toBe('bills.due_one');
    // CLDR: in Portuguese zero is said in the singular, «0 fatura».
    expect(pluralKey('bills.due', 0, 'pt', both)).toBe('bills.due_one');
  });

  it('leaves alone a message without a count, or without a form for it', () => {
    expect(pluralKey('bills.due', undefined, 'es', both)).toBe('bills.due');
    expect(pluralKey('bills.due', '1,234', 'es', both)).toBe('bills.due');
    expect(pluralKey('bills.due', 1, 'es', has('bills.due'))).toBe('bills.due');
  });

  it('finds the plural of a message written only as `_one` and `_other`', () => {
    const only = has('search.found_one', 'search.found_other');
    expect(pluralKey('search.found', 3, 'es', only)).toBe('search.found_other');
    expect(hasPluralForms('search.found', only)).toBe(true);
    expect(hasPluralForms('search', only)).toBe(false);
  });
});
