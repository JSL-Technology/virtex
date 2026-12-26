import { clockTimeIn, instantAt } from './calendar-date-in';

/** A date and a time as a person of the company types them, and the instant they name (R-03). */
describe('instantAt / clockTimeIn', () => {
  it('reads what is typed on the company clock, not on the browser one', () => {
    expect(instantAt('America/Santo_Domingo', '2026-12-20', '09:00')?.toISOString()).toBe('2026-12-20T13:00:00.000Z');
    expect(instantAt('Europe/Madrid', '2026-12-20', '09:00')?.toISOString()).toBe('2026-12-20T08:00:00.000Z');
    expect(clockTimeIn('America/Santo_Domingo', new Date('2026-12-20T03:05:59Z'))).toBe('23:05');
  });

  it('follows the zone when its clocks change', () => {
    // New York is five hours behind until 2 a.m. of 8 March 2026, and four from then on.
    expect(instantAt('America/New_York', '2026-03-08', '01:59')?.toISOString()).toBe('2026-03-08T06:59:00.000Z');
    expect(instantAt('America/New_York', '2026-03-08', '03:00')?.toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });

  it('gives back the time it was asked for', () => {
    for (const zone of ['America/Santo_Domingo', 'America/Sao_Paulo', 'Asia/Kolkata', 'UTC']) {
      expect(clockTimeIn(zone, instantAt(zone, '2026-06-30', '00:15') as Date)).toBe('00:15');
    }
  });

  it('refuses what is not a date or not a time', () => {
    for (const [date, time] of [['2026-02-31', '10:00'], ['31/12/2026', '10:00'], [null, '10:00'], ['2026-12-20', ''], ['2026-12-20', '24:00'], ['2026-12-20', undefined]] as const) {
      expect(instantAt('America/Santo_Domingo', date, time)).toBeNull();
    }
  });
});
