import { FiscalSubmissionStatus } from '@virtex/shared/types';
import { OwedBacklog, queuedBefore, RECOVERY_PROBES, RecoveryGate, recoveryPerPass } from './contingency-recovery';
import { useEnvironment } from '../../config/testing/use-environment';

/**
 * R-09: what was owed while the authority could not be reached goes in the order it was issued, the
 * first few before the rest, and the rest at a pace (DGII, «Estándares de Comportamiento Esperado en
 * la Integración», §5.2).
 */
describe('RecoveryGate', () => {
  const at = (n: number) => `2026-12-20 10:00:00.${String(n).padStart(6, '0')}`;
  const doc = (n: number, status = FiscalSubmissionStatus.CONTINGENCY) => ({ queuedAt: at(n), id: `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`, status });
  const backlog = (over: Partial<OwedBacklog> = {}): OwedBacklog => ({
    countryCode: 'DO',
    owed: 5,
    waiting: null,
    unreachableAt: new Date('2026-12-20T09:00:00Z'),
    probesInFlight: 0,
    ...over,
  });

  it('lets everything through when nothing is owed from an outage', () => {
    const gate = new RecoveryGate(null);
    expect(gate.mode).toBe('normal');
    for (let n = 0; n < 500; n++) {
      expect(gate.admits(doc(n, FiscalSubmissionStatus.PENDING))).toBe('go');
      gate.transmitted();
    }
    expect(new RecoveryGate(backlog({ owed: 0 })).mode).toBe('normal');
  });

  it('probing: sends the oldest few, then nothing until the authority decides on one', () => {
    const gate = new RecoveryGate(backlog());
    expect(gate.mode).toBe('probing');
    for (let n = 0; n < RECOVERY_PROBES; n++) {
      expect(gate.admits(doc(n))).toBe('go');
      gate.transmitted();
    }
    expect(gate.admits(doc(RECOVERY_PROBES))).toBe('awaiting_verdict');
    // Asking about the ones sent is how they are verified: never held.
    expect(gate.admits(doc(0, FiscalSubmissionStatus.SENT))).toBe('go');
  });

  it('probing: a probe sent in an earlier pass, received and undecided, holds the rest back', () => {
    const gate = new RecoveryGate(backlog({ probesInFlight: 1 }));
    expect(gate.admits(doc(1))).toBe('awaiting_verdict');
    expect(gate.admits(doc(1, FiscalSubmissionStatus.SENT))).toBe('go');
  });

  it('nothing queued after an owed document not due yet goes before it, in any mode', () => {
    const waiting = { queuedAt: at(5), id: doc(5).id };
    for (const unreachableAt of [new Date(), null]) {
      const gate = new RecoveryGate(backlog({ waiting, unreachableAt }));
      expect(gate.admits(doc(4))).toBe('go');
      expect(gate.admits(doc(6, FiscalSubmissionStatus.PENDING))).toBe('behind_earlier');
    }
  });

  it('draining: everything owed goes, at most so many per pass', () => {
    const gate = new RecoveryGate(backlog({ unreachableAt: null, owed: 10 }), 4);
    expect(gate.mode).toBe('draining');
    for (let n = 0; n < 4; n++) {
      expect(gate.admits(doc(n))).toBe('go');
      gate.transmitted();
    }
    expect(gate.admits(doc(4))).toBe('paced');
  });

  it('a verdict while probing may have ended the outage; a refreshed gate keeps its pace', () => {
    const gate = new RecoveryGate(backlog(), 2);
    expect(gate.mayHaveVerified({ status: FiscalSubmissionStatus.ACCEPTED })).toBe(true);
    expect(gate.mayHaveVerified({ status: FiscalSubmissionStatus.REJECTED })).toBe(true);
    expect(gate.mayHaveVerified({ status: FiscalSubmissionStatus.SENT })).toBe(false);
    expect(gate.mayHaveVerified({ status: FiscalSubmissionStatus.CONTINGENCY })).toBe(false);
    gate.transmitted();
    gate.refreshed(backlog({ unreachableAt: null }));
    expect(gate.mode).toBe('draining');
    expect(gate.mayHaveVerified({ status: FiscalSubmissionStatus.ACCEPTED })).toBe(false);
    expect(gate.admits(doc(1))).toBe('go');
    gate.transmitted();
    expect(gate.admits(doc(2))).toBe('paced');
  });
});

describe('queuedBefore', () => {
  it('orders by the creation time to the microsecond, then by id, as PostgreSQL does', () => {
    const a = { queuedAt: '2026-12-20 10:00:00.000100', id: 'b' };
    const b = { queuedAt: '2026-12-20 10:00:00.000900', id: 'a' };
    expect(queuedBefore(a, b)).toBe(true);
    expect(queuedBefore(b, a)).toBe(false);
    expect(queuedBefore({ ...a, id: 'a' }, a)).toBe(true);
    expect(queuedBefore(a, a)).toBe(false);
  });
});

describe('recoveryPerPass', () => {
  const inProcess = useEnvironment();
  it('is two hundred by default, configurable, and bounded', () => {
    expect(recoveryPerPass()).toBe(200);
    inProcess({ FISCAL_RECOVERY_PER_PASS: '50' });
    expect(recoveryPerPass()).toBe(50);
    for (const written of ['100000', '0', 'x']) expect(() => inProcess({ FISCAL_RECOVERY_PER_PASS: written }).assertComplete()).toThrow(/FISCAL_RECOVERY_PER_PASS/);
  });
});
