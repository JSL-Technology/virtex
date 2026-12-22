import { fiscalNumberText, sequenceOfFiscalNumber } from './queries/documents';

/** A number drawn from a range, as its market writes it, and back. */
describe('a fiscal number and its consecutive', () => {
  it.each([
    ['E41', 12, 'E410000000012'],
    ['B02', 7, 'B0200000007'],
  ])('%s %i is written %s, and read back', (documentType, sequence, text) => {
    expect(fiscalNumberText('DO', { sequence, series: '', documentType })).toBe(text);
    expect(sequenceOfFiscalNumber('DO', documentType, text)).toBe(sequence);
    expect(sequenceOfFiscalNumber('DO', documentType.toLowerCase(), ` ${text.toLowerCase()} `)).toBe(sequence);
  });

  it.each([
    ['of another type', 'DO', 'E41', 'E310000000012'],
    ['of another length', 'DO', 'E41', 'E41000000012'],
    ['with something else after its prefix', 'DO', 'E41', 'E41000000001X'],
    ['of a type the catalogue does not list', 'DO', 'E99', 'E990000000001'],
    ['of a market without masks', 'US', 'E41', 'E410000000012'],
    ['that is not there', 'DO', 'E41', null],
  ])('answers nothing for a number %s', (_label, country, type, text) => {
    expect(sequenceOfFiscalNumber(country, type, text)).toBeNull();
  });
});
