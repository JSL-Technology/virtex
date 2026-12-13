import { canonicalE164 } from './e164';

describe('canonicalE164', () => {
  it('returns the E.164 form of a number typed with separators', () => {
    expect(canonicalE164('+1 (809) 555-1234')).toBe('+18095551234');
    expect(canonicalE164('+52 55 1234 5678')).toBe('+525512345678');
    expect(canonicalE164('+18095551234')).toBe('+18095551234');
  });

  it('refuses a number without its country calling code instead of guessing one', () => {
    expect(canonicalE164('8095551234')).toBeNull();
    expect(canonicalE164('5512345678')).toBeNull();
  });

  it('refuses digit strings no numbering plan issues, which the old pattern admitted', () => {
    expect(canonicalE164('+1000000000')).toBeNull();
    expect(canonicalE164('+1809123')).toBeNull();
    expect(canonicalE164('+999123456789')).toBeNull();
  });

  it('refuses anything that is not a phone number', () => {
    expect(canonicalE164('+1809abc1234')).toBeNull();
    expect(canonicalE164('')).toBeNull();
    expect(canonicalE164(18095551234)).toBeNull();
    expect(canonicalE164(null)).toBeNull();
  });
});
