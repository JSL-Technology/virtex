import { TaxpayerType } from './contracts';
import { applicableWithholdingRegimes as applicableRegimes } from './queries/taxes';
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

    it('offers the four kinds of service as the purchase attribute the resolver reads', () => {
      expect((scheme?.serviceCategories ?? []).map((category) => category.code)).toEqual(['PROFESSIONAL', 'MOVABLE_RENTAL', 'SECURITY', 'COMMISSIONS']);
      const attribute = knownMarket('DO')?.purchases.fiscalAttributes.find((field) => field.key === 'withholdingServiceCategory');
      expect(attribute?.options?.map((option) => option.code)).toEqual(['PROFESSIONAL', 'MOVABLE_RENTAL', 'SECURITY', 'COMMISSIONS']);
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
