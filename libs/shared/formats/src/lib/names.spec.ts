import {
  isAlphanumeric,
  isDigestText,
  isErrorCode,
  isIdentifier,
  isPlainName,
  isShortCode,
  isSlug,
  plainNameOf,
  readableName,
  snakeName,
  splitName,
} from './names';

describe('the names the product gives to things', () => {
  it.each([
    [isPlainName, ['a', 'org_1-B', '7'], ['', 'a b', 'a/b', 'ñ', 'a.b', 7]],
    [isIdentifier, ['total', '_id', 'taxId2'], ['', '2fa', 'a-b', 'a.b', 'id"; drop']],
    [isSlug, ['plan-pro', '4x4'], ['', '-a', 'Plan', 'a_b', 'a b']],
    [isShortCode, ['SDQ-01', 'kg', '1'], ['', '-1', 'A 1', 'A_1', 'Ñ1']],
    [isAlphanumeric, ['B01', '55', 'e31'], ['', 'B-01', 'B 01', null]],
    [isErrorCode, ['AUTH_USER_NOT_FOUND', 'E404'], ['E4', 'auth_user', '4XX', 'AUTH USER']],
    [isDigestText, ['a'.repeat(43)], ['a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}=`]],
  ])('%p takes them and nothing else', (accepts, good, bad) => {
    for (const name of good) expect([name, accepts(name)]).toEqual([name, true]);
    for (const name of bad) expect([name, accepts(name)]).toEqual([name, false]);
  });

  it('a plain name can be asked not to pass a length', () => {
    expect(isPlainName('a'.repeat(40), 40)).toBe(true);
    expect(isPlainName('a'.repeat(41), 40)).toBe(false);
  });

  it('what cannot go in a plain name goes away, or leaves a mark in its place', () => {
    expect(plainNameOf('../a b')).toBe('ab');
    expect(plainNameOf('a.b c', '_')).toBe('a_b_c');
  });
});

describe('the words of a name', () => {
  it('are told apart by its capitals, a run of them being one word', () => {
    expect(splitName('parseXMLFile', ' ')).toBe('parse XML File');
    expect(splitName('fiscalYear2026Start', '_')).toBe('fiscalYear2026Start'.replace('Y', '_Y').replace('S', '_S'));
  });

  it('make the keys of the catalogue', () => {
    expect(snakeName('payFrequency')).toBe('pay_frequency');
    expect(snakeName('PARTIALLY_PAID')).toBe('partially_paid');
    expect(snakeName('Año fiscal')).toBe('ano_fiscal');
    expect(snakeName('B01')).toBe('b01');
  });

  it('are what is said of a field nobody has named', () => {
    expect(readableName('lines.2.expenseAccountId')).toBe('expense account');
    expect(readableName('tax_rate')).toBe('tax rate');
    expect(readableName('email')).toBe('email');
  });
});
