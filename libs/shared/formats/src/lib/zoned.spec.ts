import { instantAt, instantsOfDays, isValidTimeZone, zonedDate, zonedTime } from './zoned';

/** A date and a time as a person of the company types them, and the instant they name (R-03). */
describe('instantAt / zonedTime', () => {
  it('reads what is typed on the company clock, not on the browser one', () => {
    expect(instantAt('America/Santo_Domingo', '2026-12-20', '09:00')?.toISOString()).toBe('2026-12-20T13:00:00.000Z');
    expect(instantAt('Europe/Madrid', '2026-12-20', '09:00')?.toISOString()).toBe('2026-12-20T08:00:00.000Z');
    expect(zonedTime('America/Santo_Domingo', new Date('2026-12-20T03:05:59Z'))).toBe('23:05');
  });

  it('follows the zone when its clocks change', () => {
    // New York is five hours behind until 2 a.m. of 8 March 2026, and four from then on.
    expect(instantAt('America/New_York', '2026-03-08', '01:59')?.toISOString()).toBe('2026-03-08T06:59:00.000Z');
    expect(instantAt('America/New_York', '2026-03-08', '03:00')?.toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });

  it('keeps the seconds of a signing time', () => {
    expect(instantAt('America/Santo_Domingo', '2026-12-20', '09:00:07')?.toISOString()).toBe('2026-12-20T13:00:07.000Z');
  });

  it('gives back the time it was asked for', () => {
    for (const zone of ['America/Santo_Domingo', 'America/Sao_Paulo', 'Asia/Kolkata', 'UTC']) {
      expect(zonedTime(zone, instantAt(zone, '2026-06-30', '00:15') as Date)).toBe('00:15');
    }
  });

  it('refuses what is not a date or not a time', () => {
    for (const [date, time] of [['2026-02-31', '10:00'], ['31/12/2026', '10:00'], [null, '10:00'], ['2026-12-20', ''], ['2026-12-20', '24:00'], ['2026-12-20', undefined]] as const) {
      expect(instantAt('America/Santo_Domingo', date, time)).toBeNull();
    }
  });
});

// At 20:30 in Santo Domingo it is already tomorrow in UTC (QA R3-M02).
describe('the day of an instant', () => {
  const evening = new Date('2026-10-29T00:30:00Z');

  it('is the one of the zone asked for, not of the machine', () => {
    expect(zonedDate('America/Santo_Domingo', evening)).toBe('2026-10-28');
    expect(zonedDate('UTC', evening)).toBe('2026-10-29');
  });

  it('is told in UTC when nobody knows the zone', () => {
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(zonedDate('Not/AZone', evening)).toBe('2026-10-29');
  });
});

describe('the instants of some days', () => {
  it('begin and end with the days of the zone, the end left out', () => {
    expect(instantsOfDays('America/Santo_Domingo', '2026-10-28', '2026-10-28')).toEqual({
      start: new Date('2026-10-28T04:00:00Z'), end: new Date('2026-10-29T04:00:00Z'),
    });
  });

  it('a day on which the clocks change has its own length', () => {
    const { start, end } = instantsOfDays('America/New_York', '2026-03-08', '2026-03-08');
    expect(((end as Date).getTime() - (start as Date).getTime()) / 3_600_000).toBe(23);
  });

  it('may be open on either side', () => {
    expect(instantsOfDays('UTC', null, '2026-12-31')).toEqual({ start: null, end: new Date('2027-01-01T00:00:00Z') });
    expect(instantsOfDays('UTC', '2026-12-31', undefined)).toEqual({ start: new Date('2026-12-31T00:00:00Z'), end: null });
  });
});
