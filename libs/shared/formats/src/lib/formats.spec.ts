import { isBic, isIban } from './bank';
import { countryCodeOf, currencyCodeOf, isCountryCode, isCurrencyCode, isUuid, ISO_COUNTRY_CODES } from './codes';
import { emailOf, isEmailAddress, isPhoneText } from './contact';
import { emailField, ibanField } from './field-rule';
import { comparable, compact, escapeRegExp, isDecimalText, slugOf, withoutAccents, withoutHiddenCharacters, wordsOf } from './text';

describe('an e-mail address', () => {
  it.each(['ana@empresa.do', 'ana.perez+ventas@sub.empresa.com', 'ñandu@empresa.do', 'ana@café.do', 'ana@xn--caf-dma.do', 'ana@empresa.xn--p1ai', "o'neill@x.ie"])(
    '%s is one', (value) => expect(isEmailAddress(value)).toBe(true));

  // Each of these passed one of the five rules there were, and mail to it never arrives.
  it.each(['ana@empresa', 'ana@localhost', 'a..b@x.do', '.a@x.do', 'a.@x.do', 'a@x_y.do', 'a@-x.do', 'a@x-.do', 'ana@empresa.d', 'ana@empresa.c0m',
    'ana@[127.0.0.1]', '"a b"@x.do', 'ana@@x.do', 'ana x@x.do', 'ana@x..do', '@x.do', 'ana', '', null, `${'a'.repeat(65)}@x.do`, `a@${'x'.repeat(64)}.do`,
    `a@${'x.'.repeat(130)}do`])('%p is not', (value) => expect(isEmailAddress(value)).toBe(false));

  it('one person is one address', () => expect(emailOf(' Ana.Perez@Empresa.DO ')).toBe('ana.perez@empresa.do'));

  it('answers at once to a text made to keep it busy', () => {
    const before = Date.now();
    isEmailAddress(`${'a.'.repeat(120)}@${'x-'.repeat(5)}`);
    isEmailAddress(`a@${'a-'.repeat(120)}`);
    expect(Date.now() - before).toBeLessThan(200);
  });
});

describe('codes', () => {
  it('a country is one that exists, not two letters', () => {
    expect(isCountryCode('DO')).toBe(true);
    expect(['XX', 'do', 'DOM', '', null].some(isCountryCode)).toBe(false);
    expect(countryCodeOf(' do ')).toBe('DO');
    expect(countryCodeOf('República Dominicana')).toBeNull();
    expect(new Set(ISO_COUNTRY_CODES).size).toBe(249);
  });

  it('a currency is three capitals', () => {
    expect(isCurrencyCode('DOP')).toBe(true);
    expect(['dop', 'DO', '1US', '$$$', null].some(isCurrencyCode)).toBe(false);
    expect(currencyCodeOf(' usd ')).toBe('USD');
    expect(currencyCodeOf('US$')).toBeNull();
  });

  it('an identifier, of any version', () => {
    expect(isUuid('d8ae56d2-db0c-4d94-b8ea-72a18752f043')).toBe(true);
    expect(isUuid('D8AE56D2-DB0C-0D94-08EA-72A18752F043')).toBe(true);
    // Thirty-six letters and dashes anywhere passed for one, and the database refused it with a 500.
    expect(isUuid('-'.repeat(36))).toBe(false);
    expect(isUuid('d8ae56d2db0c4d94b8ea72a18752f043')).toBe(false);
  });
});

describe('bank identifiers', () => {
  it('an IBAN is checked by its digits, not by its length', () => {
    expect(isIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isIban('gb82west12345698765432')).toBe(true);
    expect(isIban('DE89370400440532013001')).toBe(false);
    expect(isIban('###')).toBe(false);
  });

  it('a BIC has eight or eleven characters', () => {
    expect(isBic('DEUTDEFF')).toBe(true);
    expect(isBic('deutdeff500')).toBe(true);
    expect(isBic('DEU1')).toBe(false);
    expect(isBic('DEUTDEFF5')).toBe(false);
  });
});

describe('a telephone as people write it', () => {
  it.each(['809-555-1234', '+1 (809) 555-1234', '(809) 555-1234 ext. 12', '8095551234 x5'])('%s is one', (value) => expect(isPhoneText(value)).toBe(true));
  it.each(['abc', '12345', '809-555-1234 llamar tarde', ''])('%p is not', (value) => expect(isPhoneText(value)).toBe(false));
});

describe('texts', () => {
  it('without accents, compared, and made into a name', () => {
    expect(withoutAccents('Peñón güero')).toBe('Penon guero');
    expect(comparable('  Peñón   GÜERO ')).toBe('penon guero');
    expect(wordsOf('Factura Nº 12 / RD$')).toEqual(['factura', 'n', '12', 'rd']);
    expect(slugOf('Factura Nº 12 / RD$')).toBe('factura-n-12-rd');
    expect(slugOf('Días de crédito', '_')).toBe('dias_de_credito');
    expect(slugOf('uno dos tres', '-', 8)).toBe('uno-dos');
    expect(slugOf('¿?')).toBe('');
    expect(compact(' de89 3704 ')).toBe('DE893704');
  });

  it('a text looked for as it is', () => {
    const odd = 'a.b*c+(d)[e]{f}^$|\\/-?';
    expect(new RegExp(`^${escapeRegExp(odd)}$`).test(odd)).toBe(true);
    expect(new RegExp(escapeRegExp('a.b')).test('axb')).toBe(false);
  });

  it('a decimal written as text', () => {
    expect(['0', '-12.50', '1000.0001'].every(isDecimalText)).toBe(true);
    expect(['1,000.00', '.5', '5.', '1e3', '', 5].some(isDecimalText)).toBe(false);
  });

  it('characters nobody sees are taken away', () => expect(withoutHiddenCharacters('fac\u202Etura\u0000.pdf')).toBe('factura.pdf'));
});

describe('the rule of a form field', () => {
  it('names what is wrong and lets a blank through', () => {
    expect(emailField({ value: 'ana@empresa' })).toEqual({ email: true });
    expect(emailField({ value: ' ana@empresa.do ' })).toBeNull();
    expect(emailField({ value: '' })).toBeNull();
    expect(emailField({ value: null })).toBeNull();
    expect(ibanField({ value: '###' })).toEqual({ iban: true });
  });
});
