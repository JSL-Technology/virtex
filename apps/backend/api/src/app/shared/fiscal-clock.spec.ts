import {
  DEFAULT_FISCAL_TIME_ZONE,
  countryToday,
  dayFirstDate,
  dayFirstTimestamp,
  fiscalDate,
  isValidTimeZone,
  isoToDayFirstDate,
  organizationTimeZone,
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

  describe('organizationTimeZone', () => {
    it('falls back to the country’s zone, because the column default is never right', () => {
      expect(organizationTimeZone({ country: 'DO', timezone: 'UTC' })).toBe('America/Santo_Domingo');
      expect(organizationTimeZone({ country: 'MX', timezone: null })).toBe('America/Mexico_City');
    });

    it('honours an explicit tenant zone over its country’s', () => {
      expect(organizationTimeZone({ country: 'US', timezone: 'America/Los_Angeles' })).toBe(
        'America/Los_Angeles',
      );
    });

    it('does not invent a zone for a country it does not know', () => {
      expect(organizationTimeZone({ country: 'ZZ', timezone: 'UTC' })).toBe(DEFAULT_FISCAL_TIME_ZONE);
      expect(organizationTimeZone(null)).toBe(DEFAULT_FISCAL_TIME_ZONE);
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

    it('falls back to the default zone for a country it does not know, instead of failing', () => {
      expect(countryToday('ZZ', lateEvening)).toBe(fiscalDate(DEFAULT_FISCAL_TIME_ZONE, lateEvening));
      expect(countryToday(null, lateEvening)).toBe(fiscalDate(DEFAULT_FISCAL_TIME_ZONE, lateEvening));
    });
  });

  it('survives a zone the runtime does not know instead of failing an invoice', () => {
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(() => fiscalDate('Mars/Olympus_Mons', lateAugustEvening)).not.toThrow();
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
});
