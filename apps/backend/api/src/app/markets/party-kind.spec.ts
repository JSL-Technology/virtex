import {
  TaxpayerType,
  partyKind,
  regimePartyDocument,
  taxpayerKindImpliedBy,
} from '.';

/**
 * Whether a party is a company or a natural person, and the code a regime gives the document that
 * names it — both read from what is recorded, never from the number's shape or a default (L-8b2).
 */
describe('the kind of party a document names', () => {
  it('is the one a document issued to one kind says, whatever else is missing', () => {
    expect(partyKind({ serves: 'company' })).toEqual({
      ok: true,
      kind: 'company',
    });
    expect(partyKind({ serves: 'individual', implied: 'individual' })).toEqual({
      ok: true,
      kind: 'individual',
    });
    // A kind recorded before never answers against the document.
    expect(partyKind({ serves: 'individual', known: 'company' })).toEqual({
      ok: true,
      kind: 'individual',
    });
  });

  it('refuses a stated kind or a classification the document contradicts, naming which', () => {
    expect(
      partyKind({ serves: 'company', stated: 'individual' }),
    ).toMatchObject({ ok: false, reason: 'contradicts_document' });
    expect(
      partyKind({ serves: 'individual', implied: 'company' }),
    ).toMatchObject({
      ok: false,
      reason: 'contradicts_classification',
    });
    expect(
      partyKind({ serves: 'both', stated: 'company', implied: 'individual' }),
    ).toMatchObject({
      ok: false,
      reason: 'contradicts_classification',
    });
  });

  it('for a document issued to both, is the one stated, else implied, else known, else must be said', () => {
    expect(
      partyKind({ serves: 'both', stated: 'individual', known: 'company' }),
    ).toEqual({ ok: true, kind: 'individual' });
    expect(partyKind({ serves: 'both', implied: 'company' })).toEqual({
      ok: true,
      kind: 'company',
    });
    expect(partyKind({ serves: 'both', known: 'company' })).toEqual({
      ok: true,
      kind: 'company',
    });
    expect(partyKind({ serves: 'both' })).toMatchObject({
      ok: false,
      reason: 'kind_required',
    });
  });

  it('is not changed by a classification: one implying another kind than the recorded one is refused until the kind is stated', () => {
    expect(
      partyKind({ serves: 'both', implied: 'individual', known: 'company' }),
    ).toMatchObject({
      ok: false,
      reason: 'contradicts_classification',
    });
    expect(
      partyKind({
        serves: 'both',
        stated: 'individual',
        implied: 'individual',
        known: 'company',
      }),
    ).toEqual({
      ok: true,
      kind: 'individual',
    });
  });

  it('for a party with no document, is whatever was said, or nothing', () => {
    expect(partyKind({ serves: null })).toEqual({ ok: true, kind: null });
    expect(partyKind({ serves: null, stated: 'company' })).toEqual({
      ok: true,
      kind: 'company',
    });
  });

  it('is implied only by a classification that is one kind: a withholding agent or a foreigner may be either', () => {
    expect(taxpayerKindImpliedBy(TaxpayerType.INDIVIDUAL)).toBe('individual');
    expect(taxpayerKindImpliedBy(TaxpayerType.COMPANY)).toBe('company');
    expect(taxpayerKindImpliedBy(TaxpayerType.GOVERNMENT)).toBe('company');
    expect(taxpayerKindImpliedBy(TaxpayerType.WITHHOLDING_AGENT)).toBeNull();
    expect(taxpayerKindImpliedBy(TaxpayerType.FOREIGN)).toBeNull();
    expect(taxpayerKindImpliedBy(null)).toBeNull();
  });
});

describe('the code a regime gives the document that names a party', () => {
  const code = (
    regime: string,
    market: string,
    document: { code: string; country: string },
  ) => regimePartyDocument(regime, market, document)?.code ?? null;

  it("is the document's own code for the regime", () => {
    expect(code('dian', 'CO', { code: 'NIT', country: 'CO' })).toBe('31');
    expect(code('sunat', 'PE', { code: 'DNI', country: 'PE' })).toBe('1');
    expect(code('afip', 'AR', { code: 'CUIT', country: 'AR' })).toBe('80');
  });

  it("is the market's own code for a passport, which each market declares for itself", () => {
    expect(code('dian', 'CO', { code: 'PASSPORT', country: 'XX' })).toBe('41');
    expect(code('sri', 'EC', { code: 'PASSPORT', country: 'XX' })).toBe('06');
    expect(code('sunat', 'PE', { code: 'PASSPORT', country: 'XX' })).toBe('7');
  });

  it("is the regime's foreign-tax-id code for another served market's tax document", () => {
    expect(code('dian', 'CO', { code: 'RNC', country: 'DO' })).toBe('50');
    expect(code('sri', 'EC', { code: 'NIT', country: 'CO' })).toBe('08');
    expect(code('sunat', 'PE', { code: 'RUT', country: 'CL' })).toBe('0');
  });

  it('is none for a document the regime does not name, a code under another country, or no document at all', () => {
    // AFIP's passport code is not declared (not verified against the published table), so it is refused.
    expect(code('afip', 'AR', { code: 'PASSPORT', country: 'XX' })).toBeNull();
    expect(code('nfe', 'BR', { code: 'RNC', country: 'DO' })).toBeNull();
    expect(code('dian', 'CO', { code: 'RNC', country: 'CO' })).toBeNull();
    expect(
      code('dian', 'CO', { code: 'NOT_A_DOCUMENT', country: 'CO' }),
    ).toBeNull();
  });
});
