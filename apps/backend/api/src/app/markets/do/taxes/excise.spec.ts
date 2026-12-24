import { excise, EXCISE_KEYS as K } from './excise';
import { publishedContentIssues } from '../..';
import { exciseCatalogueCoverage, officialSpecificExcise, specificExcise } from './excise-specific-amounts';
import type { MarketExciseInput } from '../../contracts';

/** What the engine does with a component: per unit × quantity, plus rate × base, rounded once. */
const amount = (perUnit: number, quantity: number) => Math.round(perUnit * quantity * 100) / 100;

const beer = {
  [K.specificCode]: '006',
  [K.adValoremCode]: '023',
  [K.alcoholDegrees]: '5',
  [K.referenceQuantity]: '24',
  [K.subquantity]: '0.355',
  [K.referenceUnitPrice]: '150',
};

const input = (over: Partial<MarketExciseInput>): MarketExciseInput => ({
  attributes: beer,
  quantity: 10,
  unitPrice: 2500,
  unitOfMeasure: 'CAJA',
  specificRate: 632.58,
  exchangeRate: 1,
  // Before the first period of the official catalogue: the tenant's fixed tax is what applies.
  date: '2026-06-15',
  ...over,
});

describe('Dominican excise (Table I of the Formato e-CF)', () => {
  it('covers codes 002 to 039, each once, and only 006–039 are inside the ITBIS base', () => {
    const codes = excise.taxes.map((t) => t.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toHaveLength(38);
    expect(codes[0]).toBe('002');
    expect(codes[codes.length - 1]).toBe('039');
    for (const tax of excise.taxes) {
      expect(tax.inConsumptionTaxBase).toBe(Number(tax.code) >= 6);
    }
  });

  it('computes beer as fields 107 and 108 say: specific first, then ad valorem on the PVP without ITBIS', () => {
    const result = excise.compute(input({}));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [specific, adValorem] = result.components;
    // 24 × 5 % × 632.58 × 0.355 × 10
    expect(specific.code).toBe('006');
    expect(specific.printedRate).toBe(632.58);
    expect(amount(specific.perUnitAmount, 10)).toBe(2694.79);
    // ((150 / 1.18) − 11.228295) / 1.10 × 10 × 24 × 0.10
    expect(adValorem.code).toBe('023');
    expect(adValorem.printedRate).toBe(10);
    expect(amount(adValorem.perUnitAmount, 10)).toBe(2528.52);
    expect(result.components.every((c) => c.inConsumptionTaxBase)).toBe(true);
    expect(result.attributes).toEqual({
      CantidadReferencia: 24,
      UnidadReferencia: '5',
      Subcantidad: 0.355,
      CodigoSubcantidad: '24',
      GradosAlcohol: 5,
      PrecioUnitarioReferencia: 150,
    });
  });

  it('computes cigarettes per pack, and the ad valorem net of the specific rate', () => {
    const result = excise.compute(
      input({
        attributes: { [K.specificCode]: '019', [K.adValoremCode]: '036', [K.referenceQuantity]: '10', [K.referenceUnitPrice]: '250' },
        quantity: 5,
        specificRate: 53.51,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(amount(result.components[0].perUnitAmount, 5)).toBe(2675.5);
    // ((250 / 1.18) − 53.51) / 1.20 × 5 × 10 × 0.20
    expect(amount(result.components[1].perUnitAmount, 5)).toBe(1319.62);
    expect(result.attributes).toMatchObject({ Subcantidad: 20, CodigoSubcantidad: '43', UnidadReferencia: '7' });
    expect(result.attributes).not.toHaveProperty('GradosAlcohol');
  });

  it('charges no specific tax in bulk, and the ad valorem on the unit price raised by 30 %', () => {
    const result = excise.compute(input({ unitOfMeasure: 'GRANEL', unitPrice: 100, quantity: 50, specificRate: null }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.components).toHaveLength(1);
    expect(result.components[0].code).toBe('023');
    expect(amount(result.components[0].perUnitAmount, 50)).toBe(650);
  });

  it('states the amounts per unit in the document currency when the rates are in pesos', () => {
    const peso = excise.compute(input({}));
    const dollar = excise.compute(input({ exchangeRate: 60 }));
    if (!peso.ok || !dollar.ok) throw new Error('expected both to compute');
    expect(dollar.components[0].perUnitAmount).toBeCloseTo(peso.components[0].perUnitAmount / 60, 10);
    expect(dollar.components[1].perUnitAmount).toBeCloseTo(peso.components[1].perUnitAmount / 60, 10);
  });

  it('charges the service taxes as a rate on the line, outside the ITBIS base', () => {
    const result = excise.compute(input({ attributes: { [K.otherCode]: '004' }, specificRate: null }));
    expect(result).toEqual({
      ok: true,
      components: [{ code: '004', printedRate: 10, rateOnBase: 0.1, perUnitAmount: 0, inConsumptionTaxBase: false }],
      attributes: {},
    });
  });

  it('refuses a specific code without the rate in force', () => {
    const result = excise.compute(input({ specificRate: null }));
    expect(result).toEqual({ ok: false, messageKey: 'invoices.excise.do.specific_rate_missing', params: { code: '006', line: 1 } });
  });

  it('refuses inconsistent or incomplete attributes before they are stored', () => {
    expect(excise.validateAttributes({})).toBeNull();
    expect(excise.validateAttributes(beer)).toBeNull();
    expect(excise.validateAttributes({ ...beer, [K.adValoremCode]: '024' })?.messageKey).toBe('invoices.excise.do.codes_do_not_match');
    expect(excise.validateAttributes({ [K.adValoremCode]: '023', [K.referenceUnitPrice]: '1' })?.messageKey).toBe(
      'invoices.excise.do.ad_valorem_needs_specific',
    );
    expect(excise.validateAttributes({ ...beer, [K.alcoholDegrees]: '' })).toEqual({
      messageKey: 'invoices.excise.do.attribute_required',
      params: { field: K.alcoholDegrees, code: '006' },
    });
    expect(excise.validateAttributes({ ...beer, [K.alcoholDegrees]: '120' })?.messageKey).toBe(
      'invoices.excise.do.alcohol_degrees_out_of_range',
    );
    expect(excise.validateAttributes({ ...beer, [K.subquantity]: 'abc' })?.messageKey).toBe('invoices.excise.do.attribute_not_a_number');
    expect(excise.validateAttributes({ [K.specificCode]: '023' })?.messageKey).toBe('invoices.excise.do.unknown_code');
    expect(excise.validateAttributes({ [K.otherCode]: '001' })?.messageKey).toBe('invoices.excise.do.unknown_code');
  });

  it('refuses a retail price too low to leave a base after the specific tax', () => {
    const result = excise.compute(input({ attributes: { ...beer, [K.referenceUnitPrice]: '5' } }));
    expect(result).toMatchObject({ ok: false, messageKey: 'invoices.excise.do.reference_price_too_low' });
  });

  it('refuses a third additional tax, which the item has no place for', () => {
    const result = excise.compute(input({ attributes: { ...beer, [K.otherCode]: '002' } }));
    expect(result).toMatchObject({ ok: false, messageKey: 'invoices.excise.do.too_many_taxes' });
  });

  it('applies only to a product that names a code', () => {
    expect(excise.appliesTo(null)).toBe(false);
    expect(excise.appliesTo({ codigoItem: 'X' })).toBe(false);
    expect(excise.appliesTo({ [K.otherCode]: '003' })).toBe(true);
  });
});

/**
 * The DGII's published specific amounts (audit 2026-12-13, R-07): a document dated in a period the
 * catalogue covers is charged the official amount whatever the tenant's fixed tax says.
 */
describe('Dominican ISC específico: the official amounts by period', () => {
  it('prices beer in October 2026 at the DGII\'s RD$768.65 per litre of absolute alcohol', () => {
    const result = excise.compute(input({ date: '2026-10-15', specificRate: 1 }));
    if (!result.ok) throw new Error(result.messageKey);
    const specific = result.components.find((c) => c.code === '006');
    expect(specific?.printedRate).toBe(768.65);
    // 5 % × 768.65 × 0.355 L × 24 per case.
    expect(amount(specific?.perUnitAmount ?? 0, 10)).toBe(amount(0.05 * 768.65 * 0.355 * 24, 10));
  });

  it('prices packs of twenty and of ten at RD$65.02 and RD$32.51 in the last quarter of 2026', () => {
    expect(officialSpecificExcise('019', '2026-12-31')?.amount).toBe(65.02);
    expect(officialSpecificExcise('020', '2026-11-02')?.amount).toBe(65.02);
    expect(officialSpecificExcise('021', '2026-10-01')?.amount).toBe(32.51);
    expect(officialSpecificExcise('022', '2026-10-01')?.amount).toBe(32.51);
    for (let code = 6; code <= 18; code++) {
      expect(officialSpecificExcise(String(code).padStart(3, '0'), '2026-10-01')?.amount).toBe(768.65);
    }
  });

  it('has no amount for a code that is not specific, nor for a date outside every period', () => {
    expect(officialSpecificExcise('023', '2026-10-01')).toBeNull();
    expect(officialSpecificExcise('006', '2026-09-30')).toBeNull();
    expect(officialSpecificExcise('006', '2027-01-01')).toBeNull();
  });

  it('falls back to the tenant\'s fixed tax outside the catalogue, and refuses a line with neither', () => {
    const fallback = excise.compute(input({ date: '2027-01-04', specificRate: 800 }));
    expect(fallback.ok && fallback.components.find((c) => c.code === '006')?.printedRate).toBe(800);
    const neither = excise.compute(input({ date: '2027-01-04', specificRate: null }));
    expect(neither).toMatchObject({ ok: false, messageKey: 'invoices.excise.do.specific_rate_missing' });
    // Inside the catalogue a missing fixed tax is no longer a refusal.
    expect(excise.compute(input({ date: '2026-10-15', specificRate: null })).ok).toBe(true);
  });

  describe('as published data', () => {
    const { definition, content } = specificExcise;
    const nextYear = { from: '2027-01-01', to: '2027-12-31', source: 'QA' };
    const withNextYear = {
      amounts: [
        ...content['amounts'],
        { base: 'ALCOHOL_LITRE', amount: 800, ...nextYear },
        { base: 'CIGARETTES_PACK_10', amount: 34, ...nextYear },
        { base: 'CIGARETTES_PACK_20', amount: 68, ...nextYear },
      ],
    };
    afterEach(() => specificExcise.reset());

    it('declares how far it reaches, and every amount says where it was read', () => {
      expect(excise.specificCoverage?.()).toEqual(exciseCatalogueCoverage());
      expect(exciseCatalogueCoverage()).toEqual({ from: '2026-10-01', to: '2026-12-31' });
      expect(definition.coversUntil(content)).toBe('2026-12-31');
      expect(publishedContentIssues(definition, content)).toEqual([]);
      for (const row of content['amounts']) expect(row['source']).toMatch(/^ISC-\d{2} /);
    });

    it('charges the amounts of a new year from the moment a version with them is in force', () => {
      specificExcise.install(withNextYear, { versionId: 'v2', revision: 2 });
      expect(officialSpecificExcise('006', '2027-01-01')?.amount).toBe(800);
      expect(officialSpecificExcise('006', '2026-12-31')?.amount).toBe(768.65);
      expect(exciseCatalogueCoverage()).toEqual({ from: '2026-10-01', to: '2027-12-31' });
    });

    it('refuses two periods that overlap, and a period without its three amounts', () => {
      const overlapping = { amounts: [...content['amounts'], { base: 'ALCOHOL_LITRE', amount: 1, from: '2026-12-31', to: '2027-03-31', source: 'QA' }] };
      expect(publishedContentIssues(definition, overlapping)).toMatchObject([{ key: 'published_data.issue.overlapping_period', table: 'amounts' }]);
      const incomplete = { amounts: withNextYear.amounts.filter((row) => row['base'] !== 'CIGARETTES_PACK_10' || row['from'] !== '2027-01-01') };
      expect(publishedContentIssues(definition, incomplete)).toEqual([
        { key: 'published_data.issue.period_incomplete', table: 'amounts', row: null, column: 'base', args: { from: '2027-01-01', missing: 'CIGARETTES_PACK_10' } },
      ]);
      // Known to the end of 2026 only: the year cannot be answered for with one amount missing.
      expect(definition.coversUntil(incomplete)).toBe('2026-12-31');
    });
  });
});
