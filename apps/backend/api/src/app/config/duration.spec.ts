import { parseDuration } from './duration';

describe('parseDuration', () => {
  it('parses every supported unit', () => {
    expect(parseDuration('30s')).toBe(30_000);
    expect(parseDuration('15m')).toBe(900_000);
    expect(parseDuration('12h')).toBe(43_200_000);
    expect(parseDuration('7d')).toBe(604_800_000);
    expect(parseDuration('2w')).toBe(1_209_600_000);
  });

  it('parses compound durations', () => {
    expect(parseDuration('1h30m')).toBe(5_400_000);
  });

  /**
   * The previous implementation silently returned 15 minutes for anything it could not parse and
   * only understood m|h|d. That was a hazard, not a default: JWT_ACCESS_EXPIRATION="900s"
   * produced a token expiring in 900 seconds while the cookie carrying it was given a 15-minute
   * max-age, so the two lifetimes diverged with no visible symptom. Misconfiguration must be loud.
   */
  it.each(['', '   ', 'abc', '15', '15x', '-5m', '15 minutes'])(
    'throws on the unparseable value %p instead of silently defaulting',
    (value) => {
      expect(() => parseDuration(value)).toThrow(/duration/);
    },
  );

  it('does not silently accept a value it only partially understands', () => {
    // '10m junk' must not quietly parse as 10 minutes.
    expect(() => parseDuration('10m junk')).toThrow(/duration/);
  });
});
