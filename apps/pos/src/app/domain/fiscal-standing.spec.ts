import { fiscalStandingOf } from './fiscal-standing';

// QA-06: the till's E31 failed on every attempt and the journal said only «Cobrada».
describe('fiscalStandingOf', () => {
  it('a ticket failing to reach the authority says so', () => {
    expect(fiscalStandingOf({ fiscalStatus: 'ERROR', fiscalCause: null })).toBe('error');
  });

  it('one still on its way says it awaits the authority', () => {
    for (const status of ['PENDING', 'SENT', 'CONTINGENCY', 'UNKNOWN', 'NOT_CONFIGURED']) {
      expect(fiscalStandingOf({ fiscalStatus: status })).toBe('pending');
    }
  });

  it('accepted, withdrawn or with no electronic document, nothing more is shown', () => {
    for (const status of ['ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS', 'WITHDRAWN', null, undefined]) {
      expect(fiscalStandingOf({ fiscalStatus: status })).toBeNull();
    }
  });

  it('rejected or never received, the cause is shown instead', () => {
    expect(fiscalStandingOf({ fiscalStatus: 'REJECTED', fiscalCause: 'REJECTED' })).toBeNull();
    expect(fiscalStandingOf({ fiscalStatus: 'ERROR', fiscalCause: 'NEVER_DELIVERED' })).toBeNull();
  });
});
