import { foreignIdentifierOf, isTaxIdShaped } from './dominican-tax-id';
import { isEcfDate, isEcfMoment } from './ecf-date';

describe('how the DGII writes what an e-CF carries', () => {
  it.each(['14-09-2026', '29-02-2024'])('%s is a date', (value) => expect(isEcfDate(value)).toBe(true));
  // `[0-9]{1,2}` is not in its schemas, nor a day that does not exist.
  it.each(['4-09-2026', '14/09/2026', '31-02-2026', '2026-09-14', '', null, undefined])('%p is not', (value) =>
    expect(isEcfDate(value)).toBe(false));

  it.each(['14-09-2026 20:30:05', '14-09-2026 00:00:00'])('%s is a moment', (value) => expect(isEcfMoment(value)).toBe(true));
  it.each(['14-09-2026', '14-09-2026 24:00:00', '14-09-2026 20:60:00', '14-09-2026T20:30:05', '31-02-2026 10:00:00', undefined])(
    '%p is not', (value) => expect(isEcfMoment(value)).toBe(false));

  it('an identifier has nine or eleven digits and nothing else', () => {
    expect(['101000001', '00100000001'].every(isTaxIdShaped)).toBe(true);
    expect(['1-01-00000-1', '10100000', '1010000011', 101000001, null].some(isTaxIdShaped)).toBe(false);
  });

  it('a foreign identifier travels in capitals, without its signs', () => {
    expect(foreignIdentifierOf('b-12.345 ñ')).toBe('B12345Ñ');
  });
});
