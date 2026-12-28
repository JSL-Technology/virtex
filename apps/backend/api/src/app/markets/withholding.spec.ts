import { TaxpayerType } from '@virtex/shared/types';
import { applicableWithholdingRegimes as applicableRegimes, creditsPurchaseTax, isPartyTaxRegime, ownTaxRegime, partyTaxRegimesFor } from './queries/taxes';
import { knownMarket } from './registry';

/** Withholding regimes apply on the document's date only (audit 2026-11-07, CMP-05). */
describe('withholding regimes in force', () => {
  const scheme = knownMarket('DO')?.taxes.withholding;
  const context = { payer: TaxpayerType.GOVERNMENT, payee: TaxpayerType.COMPANY, scope: 'SERVICES' as const };

  it('gives every built-in Dominican regime a start date and its legal basis', () => {
    for (const regime of scheme!.regimes) {
      expect(regime.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(regime.legalBasis.length).toBeGreaterThan(5);
    }
  });

  it('applies the State regimes after Ley 253-12 and not before', () => {
    expect(applicableRegimes(scheme, { ...context, on: '2026-08-01' }).map((r) => r.code)).toEqual(['DO-ITBIS-30-ESTADO', 'DO-ISR-5-ESTADO']);
    expect(applicableRegimes(scheme, { ...context, on: '2012-12-31' })).toEqual([]);
  });

  it('ends a regime the day its period ends', () => {
    const ended = { ...scheme!, regimes: scheme!.regimes.map((r) => ({ ...r, effectiveTo: '2026-06-30' })) };
    expect(applicableRegimes(ended, { ...context, on: '2026-06-30' })).toHaveLength(2);
    expect(applicableRegimes(ended, { ...context, on: '2026-07-01' })).toEqual([]);
  });

  describe('ITBIS between companies: Norma General 02-05 and its amendments, and the NG 02-2026 waiver', () => {
    const between = { payer: TaxpayerType.COMPANY, payee: TaxpayerType.COMPANY, scope: 'SERVICES' as const, on: '2026-08-01' };
    const codes = (extra: Partial<Parameters<typeof applicableRegimes>[1]>) =>
      applicableRegimes(scheme, { ...between, ...extra }).map((regime) => [regime.code, regime.rate]);

    it('withholds by the kind of service the purchase states, and nothing on a service of another kind', () => {
      expect(codes({ serviceCategory: 'PROFESSIONAL' })).toEqual([['DO-ITBIS-30-PROF', 0.3]]);
      expect(codes({ serviceCategory: 'MOVABLE_RENTAL' })).toEqual([['DO-ITBIS-30-ALQ', 0.3]]);
      expect(codes({ serviceCategory: 'SECURITY' })).toEqual([['DO-ITBIS-100-SEG', 1]]);
      expect(codes({ serviceCategory: 'COMMISSIONS' })).toEqual([['DO-ITBIS-100-COM', 1]]);
      // Cleaning, transport, anything the norm does not name: no withholding between companies.
      expect(codes({ serviceCategory: null })).toEqual([]);
      expect(codes({ scope: 'GOODS', serviceCategory: 'PROFESSIONAL' })).toEqual([]);
    });

    it('lifts it for an e-CF from 16-09-2026 (NG 02-2026), and not before, nor on a paper NCF', () => {
      expect(codes({ serviceCategory: 'PROFESSIONAL', electronic: true, on: '2026-09-16' })).toEqual([]);
      expect(codes({ serviceCategory: 'SECURITY', electronic: true, on: '2026-12-01' })).toEqual([]);
      expect(codes({ serviceCategory: 'PROFESSIONAL', electronic: true, on: '2026-09-15' })).toEqual([['DO-ITBIS-30-PROF', 0.3]]);
      expect(codes({ serviceCategory: 'PROFESSIONAL', electronic: false, on: '2026-12-01' })).toEqual([['DO-ITBIS-30-PROF', 0.3]]);
    });

    it('leaves the 100 % on a natural person (Decreto 293-11) untouched by the kind of service or the e-CF', () => {
      const person = { payee: TaxpayerType.INDIVIDUAL, on: '2026-12-01' };
      expect(codes({ ...person, serviceCategory: 'PROFESSIONAL', electronic: true })).toEqual([
        ['DO-ITBIS-100-PF', 1],
        ['DO-ISR-15-SERV-PF', 0.15],
      ]);
    });

    it('offers the kinds of service a withholding depends on as the purchase attribute the resolver reads', () => {
      const kinds = ['PROFESSIONAL', 'MOVABLE_RENTAL', 'SECURITY', 'COMMISSIONS', 'PROPERTY_RENTAL', 'TECHNICAL'];
      expect((scheme?.serviceCategories ?? []).map((category) => category.code)).toEqual(kinds);
      const attribute = knownMarket('DO')?.purchases.fiscalAttributes.find((field) => field.key === 'withholdingServiceCategory');
      expect(attribute?.options?.map((option) => option.code)).toEqual(kinds);
    });
  });

  describe('income tax on what a company pays a natural person, by kind of service (CT art. 309; R-11)', () => {
    const paid = (extra: Partial<Parameters<typeof applicableRegimes>[1]>) =>
      applicableRegimes(scheme, { payer: TaxpayerType.COMPANY, payee: TaxpayerType.INDIVIDUAL, scope: 'SERVICES', on: '2026-07-01', ...extra })
        .filter((regime) => regime.kind === 'INCOME')
        .map((regime) => [regime.code, regime.rate]);

    it('withholds 15 % on rent since Ley 30-26 and 10 % before, as a regime of its own', () => {
      expect(paid({ serviceCategory: 'PROPERTY_RENTAL' })).toEqual([['DO-ISR-15-ALQ-INM-PF', 0.15]]);
      expect(paid({ serviceCategory: 'MOVABLE_RENTAL' })).toEqual([['DO-ISR-15-ALQ-MUE-PF', 0.15]]);
      expect(paid({ serviceCategory: 'PROPERTY_RENTAL', on: '2026-06-30' })).toEqual([['DO-ISR-10-ALQ-INM-PF', 0.1]]);
      expect(paid({ serviceCategory: 'MOVABLE_RENTAL', on: '2026-06-30' })).toEqual([['DO-ISR-10-ALQ-MUE-PF', 0.1]]);
    });

    it('withholds 3 % on technical services, and 2 % before: not the 15 % on fees', () => {
      expect(paid({ serviceCategory: 'TECHNICAL' })).toEqual([['DO-ISR-3-TEC-PF', 0.03]]);
      expect(paid({ serviceCategory: 'TECHNICAL', on: '2026-06-30' })).toEqual([['DO-ISR-2-TEC-PF', 0.02]]);
      expect(paid({ serviceCategory: 'PROFESSIONAL' })).toEqual([['DO-ISR-15-SERV-PF', 0.15]]);
      expect(paid({})).toEqual([['DO-ISR-15-SERV-PF', 0.15]]);
    });

    it('withholds none of it from a company, nor when a natural person pays', () => {
      expect(paid({ serviceCategory: 'PROPERTY_RENTAL', payee: TaxpayerType.COMPANY })).toEqual([]);
      expect(paid({ serviceCategory: 'TECHNICAL', payer: TaxpayerType.INDIVIDUAL })).toEqual([]);
    });
  });

  describe('the Régimen Simplificado de Tributación (Decreto 265-19, art. 9; Revista RST 2026; R-11)', () => {
    const codes = (extra: Partial<Parameters<typeof applicableRegimes>[1]>) =>
      applicableRegimes(scheme, {
        payer: TaxpayerType.COMPANY, payee: TaxpayerType.COMPANY, payerRegistered: true, payeeTaxRegime: 'RST', scope: 'SERVICES', on: '2026-08-01', ...extra,
      }).map((regime) => [regime.code, regime.rate]);
    const WHOLE = ['DO-ITBIS-100-RST', 1];

    // The table of the Revista, row by row: buyer, supplier, ITBIS, ISR.
    it('withholds the whole ITBIS from a supplier under it, whoever buys and whatever it sells', () => {
      for (const payer of [TaxpayerType.COMPANY, TaxpayerType.INDIVIDUAL, TaxpayerType.WITHHOLDING_AGENT]) {
        for (const scope of ['GOODS', 'SERVICES'] as const) expect(codes({ payer, scope })).toEqual([WHOLE]);
      }
      expect(codes({ payee: TaxpayerType.INDIVIDUAL })).toEqual([WHOLE, ['DO-ISR-15-SERV-PF', 0.15]]);
      expect(codes({ payer: TaxpayerType.GOVERNMENT })).toEqual([['DO-ISR-5-ESTADO', 0.05], WHOLE].sort((a, b) => (a === WHOLE ? -1 : b === WHOLE ? 1 : 0)));
    });

    it('is above the 30 % of the norm between companies, and an e-CF does not lift it', () => {
      expect(codes({ serviceCategory: 'PROFESSIONAL' })).toEqual([WHOLE]);
      expect(codes({ serviceCategory: 'PROFESSIONAL', electronic: true, on: '2026-12-01' })).toEqual([WHOLE]);
    });

    it('is of a buyer known to be a taxpayer, and since the regime exists', () => {
      expect(codes({ payerRegistered: undefined })).toEqual([]);
      expect(codes({ on: '2019-07-31' })).toEqual([]);
    });

    it('has a buyer under it withhold no ITBIS, and the income tax like anyone else', () => {
      const buyer = { payerTaxRegime: 'RST' };
      expect(codes({ ...buyer })).toEqual([]);
      expect(codes({ ...buyer, payeeTaxRegime: null, serviceCategory: 'SECURITY' })).toEqual([]);
      expect(codes({ ...buyer, payeeTaxRegime: null, payee: TaxpayerType.INDIVIDUAL })).toEqual([['DO-ISR-15-SERV-PF', 0.15]]);
      expect(codes({ ...buyer, payeeTaxRegime: null, payee: TaxpayerType.INDIVIDUAL, payeeRegistered: false, scope: 'GOODS' })).toEqual([]);
    });

    it('is read from what the company declared, in any of its three modalities, and credits no ITBIS', () => {
      for (const regimenTributario of ['RST_INGRESOS', 'RST_COMPRAS', 'RST_AGROPECUARIO']) {
        expect(ownTaxRegime('DO', { regimenTributario })).toBe('RST');
        expect(creditsPurchaseTax('DO', { regimenTributario })).toBe(false);
      }
      for (const profile of [{ regimenTributario: 'ORDINARIO' }, {}, null]) {
        expect(ownTaxRegime('DO', profile)).toBeNull();
        expect(creditsPurchaseTax('DO', profile)).toBe(true);
      }
    });

    it('is a regime of the Dominican market only', () => {
      expect(partyTaxRegimesFor('DO').map((regime) => regime.code)).toEqual(['RST']);
      expect(isPartyTaxRegime('DO', 'RST')).toBe(true);
      expect(isPartyTaxRegime('MX', 'RST')).toBe(false);
      expect(partyTaxRegimesFor('US')).toEqual([]);
      expect(creditsPurchaseTax('MX', { regimenTributario: 'RST_COMPRAS' })).toBe(true);
    });
  });

  describe('a purchase from a person not registered as a taxpayer (NG 05-19, art. 7, párr. II; QA-10)', () => {
    const codes = (extra: Partial<Parameters<typeof applicableRegimes>[1]>) =>
      applicableRegimes(scheme, {
        payer: TaxpayerType.COMPANY, payee: TaxpayerType.INDIVIDUAL, payeeRegistered: false, scope: 'GOODS', on: '2026-12-01', ...extra,
      }).map((regime) => [regime.code, regime.rate]);

    it('withholds the whole ITBIS on goods as on services, whoever pays', () => {
      for (const payer of [TaxpayerType.COMPANY, TaxpayerType.WITHHOLDING_AGENT, TaxpayerType.INDIVIDUAL]) {
        expect(codes({ payer })).toEqual([['DO-ITBIS-100-COMPRAS', 1]]);
      }
      expect(codes({ payer: TaxpayerType.GOVERNMENT })).toEqual([['DO-ITBIS-100-COMPRAS', 1], ['DO-ISR-15-ESTADO-PF-NO-REG', 0.15]]);
      expect(codes({ scope: 'SERVICES' })).toEqual([['DO-ITBIS-100-COMPRAS', 1], ['DO-ISR-15-SERV-PF', 0.15]]);
    });

    it('nothing on goods from a person who is registered, nor before the norm', () => {
      expect(codes({ payeeRegistered: true })).toEqual([]);
      expect(codes({ on: '2019-04-07' })).toEqual([]);
    });
  });

  describe('payments by the State: the 5 % (CT art. 309 lit. e), unregistered natural persons and the e-CF waiver', () => {
    const state = { payer: TaxpayerType.GOVERNMENT, scope: 'SERVICES' as const };
    const codes = (extra: Partial<Parameters<typeof applicableRegimes>[1]>) =>
      applicableRegimes(scheme, { ...state, payee: TaxpayerType.INDIVIDUAL, on: '2026-08-01', ...extra }).map((regime) => [regime.code, regime.rate]);

    it('withholds 5 % ISR from a registered natural person, not the 10 %/15 % of private payers (DGII CA70)', () => {
      expect(codes({})).toEqual([['DO-ITBIS-100-PF', 1], ['DO-ISR-5-ESTADO', 0.05]]);
      expect(codes({ payeeRegistered: true })).toEqual([['DO-ITBIS-100-PF', 1], ['DO-ISR-5-ESTADO', 0.05]]);
      // Goods from a natural person: the State's general 30 % of the ITBIS.
      expect(codes({ scope: 'GOODS' })).toEqual([['DO-ITBIS-30-ESTADO', 0.3], ['DO-ISR-5-ESTADO', 0.05]]);
    });

    it('withholds 15 % from an unregistered natural person after Ley 30-26, and 10 % before', () => {
      // Their ITBIS in full, as before, now under the norm on purchases from the unregistered (NG 05-19).
      expect(codes({ payeeRegistered: false })).toEqual([['DO-ITBIS-100-COMPRAS', 1], ['DO-ISR-15-ESTADO-PF-NO-REG', 0.15]]);
      expect(codes({ payeeRegistered: false, on: '2026-06-30' })).toEqual([['DO-ITBIS-100-COMPRAS', 1], ['DO-ISR-10-ESTADO-PF-NO-REG', 0.1]]);
    });

    it('lifts only the 5 % when the operation is backed by an e-CF, for natural and legal persons alike', () => {
      expect(codes({ electronic: true })).toEqual([['DO-ITBIS-100-PF', 1]]);
      expect(codes({ electronic: true, payee: TaxpayerType.COMPANY })).toEqual([['DO-ITBIS-30-ESTADO', 0.3]]);
      // Before Ley 32-23 there was no waiver.
      expect(codes({ electronic: true, on: '2023-05-15' })).toEqual([['DO-ITBIS-100-PF', 1], ['DO-ISR-5-ESTADO', 0.05]]);
    });

    it('still withholds 15 % ISR when a company pays a natural person for services', () => {
      const company = applicableRegimes(scheme, { payer: TaxpayerType.COMPANY, payee: TaxpayerType.INDIVIDUAL, scope: 'SERVICES', on: '2026-08-01' });
      expect(company.map((r) => [r.code, r.rate])).toContainEqual(['DO-ISR-15-SERV-PF', 0.15]);
      expect(company.map((r) => r.code)).not.toContain('DO-ISR-5-ESTADO');
    });
  });
});
