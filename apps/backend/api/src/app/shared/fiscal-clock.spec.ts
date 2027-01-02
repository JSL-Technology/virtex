import { BadRequestError } from '../i18n/localized.exception';
import {
  UnknownTimeZoneError,
  countryToday,
  dayFirstDate,
  dayFirstTimestamp,
  fiscalDate,
  isIanaTimeZone,
  isoLocalTimestamp,
  isoOffsetTimestamp,
  isoToDayFirstDate,
  marketTimeZone,
} from './fiscal-clock';

/**
 * Fiscal dates are statements about local time in the taxpayer's country, and the server runs in
 * UTC. Every case below is one that produced a wrong date before.
 */
describe('fiscal-clock', () => {
  // 2026-09-01T00:30:00Z is 2026-08-31 20:30 in Santo Domingo: still August, still yesterday.
  const lateAugustEvening = new Date('2026-09-01T00:30:00Z');

  it('reads the calendar day in the taxpayer’s zone, not the server’s', () => {
    expect(fiscalDate('America/Santo_Domingo', lateAugustEvening)).toBe('2026-08-31');
    expect(fiscalDate('UTC', lateAugustEvening)).toBe('2026-09-01');
  });

  it('keeps a late-evening sale in the month it was made', () => {
    // The whole point: this document belongs to August's 607, not September's.
    expect(fiscalDate('America/Santo_Domingo', lateAugustEvening).startsWith('2026-08')).toBe(true);
  });

  it('formats DGII dates as DD-MM-YYYY', () => {
    expect(dayFirstDate('America/Santo_Domingo', lateAugustEvening)).toBe('31-08-2026');
  });

  it('formats FechaHoraFirma as DD-MM-YYYY HH:mm:ss in local time', () => {
    expect(dayFirstTimestamp('America/Santo_Domingo', lateAugustEvening)).toBe('31-08-2026 20:30:00');
  });

  it('states the SEFAZ’s dhEmi on the company’s clock with that clock’s own offset', () => {
    // 01:10 UTC on 1 July is 30 June in São Paulo (−03:00) and in Manaus (−04:00): the month of the
    // NF-e’s key is June in both.
    const at = new Date('2027-07-01T01:10:00Z');
    expect(isoOffsetTimestamp('America/Sao_Paulo', at)).toBe('2027-06-30T22:10:00-03:00');
    expect(isoOffsetTimestamp('America/Manaus', at)).toBe('2027-06-30T21:10:00-04:00');
  });

  it('renders midnight as 00, never 24', () => {
    const midnight = new Date('2026-08-31T04:00:00Z'); // 00:00 in Santo Domingo
    expect(dayFirstTimestamp('America/Santo_Domingo', midnight)).toBe('31-08-2026 00:00:00');
  });

  it('follows daylight saving rather than a fixed offset', () => {
    // Santiago is UTC−4 in January (southern summer) and UTC−3 in July. A hardcoded offset is
    // wrong for half the year in exactly the markets this product sells into.
    const january = new Date('2026-01-15T12:00:00Z');
    const july = new Date('2026-07-15T12:00:00Z');
    const janHour = dayFirstTimestamp('America/Santiago', january).split(' ')[1].slice(0, 2);
    const julHour = dayFirstTimestamp('America/Santiago', july).split(' ')[1].slice(0, 2);
    expect(janHour).not.toBe(julHour);
  });

  it('re-renders an ISO date without moving it across a zone', () => {
    expect(isoToDayFirstDate('2026-08-31')).toBe('31-08-2026');
    expect(isoToDayFirstDate('2026-08-31T23:00:00.000Z')).toBe('31-08-2026');
  });

  describe('isIanaTimeZone', () => {
    it('accepts UTC and the zones named by their area', () => {
      for (const zone of ['UTC', 'America/Santo_Domingo', 'America/Argentina/Buenos_Aires', 'Asia/Tokyo', 'Etc/GMT+4']) {
        expect(isIanaTimeZone(zone)).toBe(true);
      }
    });

    // PostgreSQL lists every one of these in `pg_timezone_names`; `localtime` is the server's clock.
    it('refuses the names that are no place, and the compatibility names', () => {
      for (const zone of ['localtime', 'Factory', 'posixrules', 'EST5EDT', 'US/Eastern', 'GMT', 'America/Nowhere', '']) {
        expect(isIanaTimeZone(zone)).toBe(false);
      }
    });
  });

  describe('marketTimeZone', () => {
    it('is the zone of the market’s commercial life', () => {
      expect(marketTimeZone('DO')).toBe('America/Santo_Domingo');
      expect(marketTimeZone('mx')).toBe('America/Mexico_City');
    });

    // L-9c: it answered `'UTC'` for a country it did not know, and a statutory date read on that
    // clock is a day off every evening. A country this version does not describe is refused.
    it('refuses a country it does not know instead of making up a zone for it', () => {
      expect(() => marketTimeZone('ZZ')).toThrow(BadRequestError);
    });
  });

  describe('countryToday', () => {
    // 2026-12-19T01:00:00Z is 21:00 on the 18th in Santo Domingo: the UTC calendar already says the 19th.
    const lateEvening = new Date('2026-12-19T01:00:00Z');

    it('is the market’s own day, not the server’s', () => {
      expect(countryToday('DO', lateEvening)).toBe('2026-12-18');
      expect(countryToday('do', lateEvening)).toBe('2026-12-18');
      expect(countryToday('DO', new Date('2026-12-19T04:00:00Z'))).toBe('2026-12-19');
      expect(countryToday('CO', lateEvening)).toBe('2026-12-18');
    });

    it('refuses a country it does not know instead of reading the UTC day for it', () => {
      expect(() => countryToday('ZZ', lateEvening)).toThrow(BadRequestError);
    });
  });

  it("refuses to state a date with no zone, rather than on the runtime's clock", () => {
    // `Intl` reads a missing or empty zone as the server's own: a company whose zone was not loaded
    // was dated on the server's calendar (F-45).
    const at = new Date('2026-08-31T23:30:00Z');
    expect(() => fiscalDate(undefined as unknown as string, at)).toThrow(UnknownTimeZoneError);
    expect(() => fiscalDate('', at)).toThrow(UnknownTimeZoneError);
    expect(() => fiscalDate(null as unknown as string, at)).toThrow(UnknownTimeZoneError);
  });

  // L-9c: an unknown zone was read as UTC without a word, which dates an e-CF signed at 20:30 in
  // Santo Domingo the following day. A zone is checked when it is stored; one the clock cannot read
  // is a fault, and it says which zone.
  it('refuses to state a date in a zone the runtime does not know', () => {
    expect(isIanaTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(() => fiscalDate('Mars/Olympus_Mons', lateAugustEvening)).toThrow(UnknownTimeZoneError);
    expect(() => dayFirstTimestamp('Mars/Olympus_Mons', lateAugustEvening)).toThrow('Mars/Olympus_Mons');
  });

  /** R-15: a sale dates a dozen things, and making a formatter costs ten times what using it does. */
  it('makes one clock per zone, and each keeps its own time', () => {
    const lateEvening = new Date('2026-12-19T01:00:00Z');
    const made = jest.spyOn(Intl, 'DateTimeFormat');
    try {
      for (let sale = 0; sale < 50; sale++) {
        expect(fiscalDate('Pacific/Chatham', lateEvening)).toBe('2026-12-19');
        expect(fiscalDate('America/Noronha', lateEvening)).toBe('2026-12-18');
      }
      expect(made).toHaveBeenCalledTimes(2);
    } finally {
      made.mockRestore();
    }
  });

  describe('isoLocalTimestamp', () => {
    it('is the wall-clock time where the company is, to the second, with no zone designator', () => {
      // 00:30 UTC on 11 June is still 10 June, 20:30, in Santiago (UTC−4 in its winter).
      expect(isoLocalTimestamp('America/Santiago', new Date('2026-06-11T00:30:05Z'))).toBe('2026-06-10T20:30:05');
      expect(isoLocalTimestamp('Asia/Tokyo', new Date('2026-06-11T00:30:05Z'))).toBe('2026-06-11T09:30:05');
    });

    it('writes midnight as 00, not 24', () => {
      expect(isoLocalTimestamp('UTC', new Date('2026-06-11T00:00:00Z'))).toBe('2026-06-11T00:00:00');
    });

    it('refuses a zone that is not one', () => {
      expect(() => isoLocalTimestamp('Chile/Nowhere', new Date())).toThrow(UnknownTimeZoneError);
    });
  });
});
