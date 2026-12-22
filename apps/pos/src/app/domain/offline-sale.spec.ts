import {
  ContingencyAttestation,
  OfflineHolding,
  OfflineMeans,
  QueuedSale,
  offlineOutlook,
  paperAllowed,
  settleHolding,
  takeNumber,
  undeclaredContingency,
} from './offline-sale';

const at = (iso: string) => new Date(iso);

describe('paperAllowed', () => {
  const holding: OfflineHolding = { numbers: [], contingencyRequired: true, contingencyCoveredUntil: null, contingencyTermDays: 15 };
  const recorded: ContingencyAttestation = { reference: 'OV-1', attestedAt: '2026-12-01T12:00:00.000Z', attestedBy: null };

  it('asks nothing of a company that does not issue electronically', () => {
    expect(paperAllowed({ ...holding, contingencyRequired: false }, at('2026-12-01T12:00:00Z'), null)).toBe(true);
  });

  it('refuses without a contingency, and allows until the one the server knows expires', () => {
    expect(paperAllowed(holding, at('2026-12-01T12:00:00Z'), null)).toBe(false);
    const covered = { ...holding, contingencyCoveredUntil: '2026-12-10T00:00:00.000Z' };
    expect(paperAllowed(covered, at('2026-12-10T00:00:00Z'), null)).toBe(true);
    expect(paperAllowed(covered, at('2026-12-10T00:00:01Z'), null)).toBe(false);
  });

  it('lets the cashier’s own record stand for as long as a contingency lasts, and no longer (art. 40.2)', () => {
    expect(paperAllowed(holding, at('2026-12-16T12:00:00Z'), recorded)).toBe(true);
    expect(paperAllowed(holding, at('2026-12-16T12:00:01Z'), recorded)).toBe(false);
    expect(paperAllowed(holding, at('2026-12-02T12:00:00Z'), { ...recorded, reference: '  ' })).toBe(false);
  });

  it('takes the record without a term from a till an older server reserved for', () => {
    expect(paperAllowed({ numbers: [], contingencyRequired: true }, at('2027-02-01T12:00:00Z'), recorded)).toBe(true);
  });
});

describe('undeclaredContingency', () => {
  const sale = (issuedAt: string, over: Partial<QueuedSale> = {}): QueuedSale =>
    ({ key: issuedAt, payload: { offline: { fiscalNumber: 'B0200000001', issuedAt } }, sale: {}, ...over }) as QueuedSale;
  const refused = { errorKey: 'einvoicing.paper_document_requires_contingency' };

  it('is nothing while no sale was refused for it', () => {
    expect(undeclaredContingency([sale('2026-12-02T12:00:00.000Z'), sale('2026-12-02T13:00:00.000Z', { errorKey: 'pos.no_open_shift' })])).toBeNull();
  });

  it('must have started by the time the first of those sales was allowed', () => {
    const contingency = { reference: 'OV-1', attestedAt: '2026-12-02T11:30:00.000Z', attestedBy: null };
    expect(
      undeclaredContingency([
        sale('2026-12-01T09:00:00.000Z'),
        sale('2026-12-02T12:00:00.000Z', { ...refused, contingency }),
        sale('2026-12-02T11:45:00.000Z', refused),
      ]),
    ).toEqual({ sales: 2, since: '2026-12-02T11:30:00.000Z', reference: 'OV-1' });
    // Rung before anyone recorded anything (the server's own contingency had just ended): its hour rules.
    expect(undeclaredContingency([sale('2026-12-02T10:00:00.000Z', refused)])).toEqual({ sales: 1, since: '2026-12-02T10:00:00.000Z', reference: null });
  });
});

const number = (fiscalNumber: string, over: object = {}) => ({ fiscalNumber, documentType: fiscalNumber.slice(0, 3), expiresOn: null, ...over });
const signed = (fiscalNumber: string, over: object = {}) => number(fiscalNumber, { electronic: true, ...over });

/** The order the authority allows (DO: Decreto 587-24, art. 40): electronic for want of a connection, paper under a declared contingency. */
describe('offlineOutlook', () => {
  const holding: OfflineHolding = {
    numbers: [number('B0200000001'), signed('E320000000001'), signed('E320000000002'), signed('E310000000001')],
    contingencyRequired: true,
    contingencyCoveredUntil: null,
    contingencyTermDays: 15,
  };
  const recorded: ContingencyAttestation = { reference: 'OV-1', attestedAt: '2026-12-22T12:00:00.000Z', attestedBy: null };
  const means = (over: Partial<OfflineMeans> = {}): OfflineMeans => ({
    holding, signs: { consumer: 'E32', taxpayer: 'E31' }, attestation: null, at: at('2026-12-22T15:00:00Z'), today: '2026-12-22', ...over,
  });

  it('losing the connection is no reason to print on paper: the document is signed', () => {
    expect(offlineOutlook(means(), false)).toEqual({ route: 'ELECTRONIC', count: 2, refusal: null });
    expect(offlineOutlook(means(), true)).toEqual({ route: 'ELECTRONIC', count: 1, refusal: null });
    // Not even with a contingency the cashier recorded: the server never confirmed it.
    expect(offlineOutlook(means({ attestation: recorded }), false).route).toBe('ELECTRONIC');
  });

  it('prints on paper while the contingency the server knows lasts, and signs again after', () => {
    const covered = { ...holding, contingencyCoveredUntil: '2026-12-22T16:00:00.000Z' };
    expect(offlineOutlook(means({ holding: covered }), false)).toEqual({ route: 'PAPER', count: 1, refusal: null });
    expect(offlineOutlook(means({ holding: covered, at: at('2026-12-22T16:00:01Z') }), false).route).toBe('ELECTRONIC');
    // A taxpayer's is never printed on paper by a till that cannot check who they are.
    expect(offlineOutlook(means({ holding: covered }), true).route).toBe('ELECTRONIC');
  });

  it('without a key, paper is what is left, and only where it is valid', () => {
    expect(offlineOutlook(means({ signs: null }), false)).toEqual({ route: null, count: 0, refusal: 'pos.offline_sale.contingency_not_declared' });
    expect(offlineOutlook(means({ signs: null, attestation: recorded }), false).route).toBe('PAPER');
    expect(offlineOutlook(means({ signs: null, holding: { ...holding, contingencyRequired: false } }), false).route).toBe('PAPER');
    expect(offlineOutlook(means({ signs: null }), true).refusal).toBe('pos.offline_buyer_tax_id');
  });

  it('says what is missing when nothing can be issued', () => {
    expect(offlineOutlook(means({ holding: null }), false).refusal).toBe('pos.offline_sale.no_numbers');
    expect(offlineOutlook(means({ holding: { ...holding, numbers: [signed('E320000000001')] } }), true).refusal).toBe('pos.offline_sale.no_taxpayer_numbers');
    // Past its authorisation, a number is none; on its last day it still is one.
    const lapsing = { ...holding, numbers: [signed('E320000000001', { expiresOn: '2026-12-21' }), signed('E320000000002', { expiresOn: '2026-12-22' })] };
    expect(offlineOutlook(means({ holding: lapsing }), false).count).toBe(1);
  });
});

describe('takeNumber', () => {
  const held = [number('B0200000001'), signed('E320000000001', { expiresOn: '2026-01-01' }), signed('E320000000002'), signed('E310000000001')];

  it('takes the next one of the kind asked for, never one of the other', () => {
    expect(takeNumber(held, '2026-12-22', 'E32').number?.fiscalNumber).toBe('E320000000002');
    expect(takeNumber(held, '2026-12-22', 'E32').rest).toHaveLength(3);
    expect(takeNumber(held, '2026-12-22').number?.fiscalNumber).toBe('B0200000001');
    expect(takeNumber(held.slice(1), '2026-12-22')).toEqual({ number: null, rest: held.slice(1) });
  });
});

describe('settleHolding', () => {
  const held = (targets?: OfflineHolding['targets']): OfflineHolding => ({
    numbers: [number('B0200000001'), number('B0200000002', { expiresOn: '2026-01-01' }), number('B0200000003'), signed('E320000000001')],
    targets,
    contingencyRequired: true,
  });
  const left = (holding: OfflineHolding) => holding.numbers.map((one) => one.fiscalNumber);

  it('keeps the oldest up to what the company wants, and gives back the rest and the lapsed', () => {
    const { kept, surplus } = settleHolding(held([{ documentType: 'B02', count: 1 }]), new Set(), '2026-12-22');
    expect(left(kept)).toEqual(['B0200000001']);
    expect(surplus).toEqual(['B0200000002', 'B0200000003', 'E320000000001']);
  });

  it('neither keeps nor gives back what was printed, and gives nothing back to a server that says no targets', () => {
    const { kept, surplus } = settleHolding(held([{ documentType: 'B02', count: 5 }]), new Set(['B0200000001', 'E320000000001']), '2026-12-22');
    expect(left(kept)).toEqual(['B0200000003']);
    expect(surplus).toEqual(['B0200000002']);
    expect(settleHolding(held(), new Set(['B0200000001']), '2026-12-22')).toMatchObject({ surplus: [], kept: { numbers: { length: 3 } } });
  });
});
