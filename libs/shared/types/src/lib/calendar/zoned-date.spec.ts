import { UnknownTimeZoneError, zonedOffsetTimestamp } from './zoned-date';

/**
 * A timestamp with its offset states one instant: the wall clock and how far it is from UTC. Every
 * case is one where a constant offset, or the server's clock, states another instant.
 */
describe('zonedOffsetTimestamp', () => {
  it('states the wall clock of the zone and its offset, which name the same instant', () => {
    const at = new Date('2027-01-02T14:05:09Z');
    expect(zonedOffsetTimestamp('America/Sao_Paulo', at)).toBe(
      '2027-01-02T11:05:09-03:00',
    );
    expect(
      new Date(zonedOffsetTimestamp('America/Sao_Paulo', at)).getTime(),
    ).toBe(at.getTime());
    expect(zonedOffsetTimestamp('UTC', at)).toBe('2027-01-02T14:05:09+00:00');
  });

  it('keeps an evening sale on its own day and month, across the UTC midnight', () => {
    // 02:30 UTC on 1 February is 23:30 on 31 January in São Paulo.
    expect(
      zonedOffsetTimestamp(
        'America/Sao_Paulo',
        new Date('2027-02-01T02:30:00Z'),
      ),
    ).toBe('2027-01-31T23:30:00-03:00');
  });

  it('reads each Brazilian zone’s own offset: none is −03:00 by default', () => {
    const at = new Date('2027-01-02T12:00:00Z');
    expect(zonedOffsetTimestamp('America/Manaus', at)).toBe(
      '2027-01-02T08:00:00-04:00',
    );
    expect(zonedOffsetTimestamp('America/Rio_Branco', at)).toBe(
      '2027-01-02T07:00:00-05:00',
    );
    expect(zonedOffsetTimestamp('America/Noronha', at)).toBe(
      '2027-01-02T10:00:00-02:00',
    );
  });

  it('follows a daylight-saving change, because the offset is read at the instant', () => {
    // Santiago is on −03:00 in its summer and −04:00 in its winter.
    expect(
      zonedOffsetTimestamp(
        'America/Santiago',
        new Date('2027-01-15T12:00:00Z'),
      ),
    ).toBe('2027-01-15T09:00:00-03:00');
    expect(
      zonedOffsetTimestamp(
        'America/Santiago',
        new Date('2027-07-15T12:00:00Z'),
      ),
    ).toBe('2027-07-15T08:00:00-04:00');
  });

  it('states an offset that is not a whole number of hours', () => {
    expect(
      zonedOffsetTimestamp('Asia/Kolkata', new Date('2027-01-02T12:00:00Z')),
    ).toBe('2027-01-02T17:30:00+05:30');
    expect(
      zonedOffsetTimestamp(
        'America/St_Johns',
        new Date('2027-01-02T12:00:00Z'),
      ),
    ).toBe('2027-01-02T08:30:00-03:30');
  });

  it('drops the milliseconds rather than rounding the second up', () => {
    expect(
      zonedOffsetTimestamp(
        'America/Sao_Paulo',
        new Date('2027-01-02T14:05:09.999Z'),
      ),
    ).toBe('2027-01-02T11:05:09-03:00');
  });

  it('refuses a zone the runtime does not know, rather than stating UTC', () => {
    expect(() => zonedOffsetTimestamp('America/Atlantis', new Date())).toThrow(
      UnknownTimeZoneError,
    );
    expect(() => zonedOffsetTimestamp('', new Date())).toThrow(
      UnknownTimeZoneError,
    );
  });
});
