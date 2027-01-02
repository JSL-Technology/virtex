import { monthlyQuotaWindow } from './quota-window';

describe('monthly quota window', () => {
  const d = (iso: string) => new Date(iso);
  const SANTO_DOMINGO = 'America/Santo_Domingo';

  it('an ANNUAL plan still resets the monthly quota every month (the key used to be the year end)', () => {
    const periodEnd = d('2027-11-07T00:00:00Z');
    const w = monthlyQuotaWindow(periodEnd, periodEnd, SANTO_DOMINGO, d('2026-11-08T12:00:00Z'));
    expect(w.key).toBe('2026-12-07');
    expect(w.from.toISOString()).toBe('2026-11-07T00:00:00.000Z');
    expect(w.to.toISOString()).toBe('2026-12-07T00:00:00.000Z');
    // A month later, a new window and a new counter.
    expect(monthlyQuotaWindow(periodEnd, periodEnd, SANTO_DOMINGO, d('2026-12-07T00:00:01Z')).key).toBe('2027-01-07');
  });

  it('a MONTHLY plan keeps its period as the window', () => {
    const periodEnd = d('2026-11-20T00:00:00Z');
    expect(monthlyQuotaWindow(periodEnd, periodEnd, SANTO_DOMINGO, d('2026-11-08T00:00:00Z')).key).toBe('2026-11-20');
  });

  it('an anchor on the 31st does not drift', () => {
    const periodEnd = d('2027-01-31T00:00:00Z');
    expect(monthlyQuotaWindow(periodEnd, periodEnd, SANTO_DOMINGO, d('2026-11-15T00:00:00Z')).key).toBe('2026-11-30');
    expect(monthlyQuotaWindow(periodEnd, periodEnd, SANTO_DOMINGO, d('2026-12-15T00:00:00Z')).key).toBe('2026-12-31');
  });

  it('in the grace period after the period ended, windows keep moving forward', () => {
    const periodEnd = d('2026-10-01T00:00:00Z');
    const grace = d('2026-12-01T00:00:00Z');
    expect(monthlyQuotaWindow(periodEnd, grace, SANTO_DOMINGO, d('2026-11-08T00:00:00Z')).key).toBe('2026-12-01');
  });

  it("without a live subscription it is the company's month, from its midnight", () => {
    // 02:00 UTC on 1 December is 22:00 on 30 November in Santo Domingo: still November's quota.
    const lastEvening = monthlyQuotaWindow(null, null, SANTO_DOMINGO, d('2026-12-01T02:00:00Z'));
    expect(lastEvening.key).toBe('2026-11');
    expect(lastEvening.from.toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(lastEvening.to.toISOString()).toBe('2026-12-01T04:00:00.000Z');
    // The same instant is already December in Madrid.
    expect(monthlyQuotaWindow(null, null, 'Europe/Madrid', d('2026-12-01T02:00:00Z')).key).toBe('2026-12');
  });

  it('refuses a zone it cannot read rather than counting in UTC', () => {
    expect(() => monthlyQuotaWindow(null, null, 'Mars/Olympus_Mons', d('2026-11-08T00:00:00Z'))).toThrow(RangeError);
  });

  it('without a live subscription it is the calendar month', () => {
    expect(monthlyQuotaWindow(null, null, SANTO_DOMINGO, d('2026-11-08T00:00:00Z')).key).toBe('2026-11');
    expect(monthlyQuotaWindow(d('2026-01-01T00:00:00Z'), d('2026-01-01T00:00:00Z'), SANTO_DOMINGO, d('2026-11-08T00:00:00Z')).key).toBe('2026-11');
  });
});
