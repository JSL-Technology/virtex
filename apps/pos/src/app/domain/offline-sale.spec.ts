import {
  ContingencyAttestation,
  OfflineHolding,
  QueuedSale,
  paperAllowed,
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
