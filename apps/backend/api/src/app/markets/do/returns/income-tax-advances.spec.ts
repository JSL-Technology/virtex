import type { ReturnDataset } from '../../contracts';
import {
  advanceSchedule,
  corporateIncomeTaxRate,
  fiscalYearOf,
  incomeTaxAdvances,
} from './income-tax-advances';

/**
 * Art. 297 and art. 314 of the Código Tributario as Ley 30-26 (arts. 15 and 23) wrote them, read from
 * the law's published text (`_fuentes`).
 */
describe('DGII — ISR de sociedades: tasa y anticipos (Ley 30-26)', () => {
  describe('the corporate rate (art. 297)', () => {
    it('is 27 %, and 30 % in 2026–2028 from RD$1,000 million of income', () => {
      expect(corporateIncomeTaxRate(2026, 999_999_999.99)).toBe(0.27);
      expect(corporateIncomeTaxRate(2026, 1_000_000_000)).toBe(0.3);
      expect(corporateIncomeTaxRate(2028, 5_000_000_000)).toBe(0.3);
      expect(corporateIncomeTaxRate(2029, 5_000_000_000)).toBe(0.27);
      expect(corporateIncomeTaxRate(2025, 5_000_000_000)).toBe(0.27);
      expect(corporateIncomeTaxRate(2027, null)).toBe(0.27);
    });
  });

  describe('the fiscal year a month falls in', () => {
    it('names the year by its closing and counts months from the one after it', () => {
      expect(fiscalYearOf({ year: 2027, month: 1 }, 12)).toEqual({
        endYear: 2027,
        month: 1,
      });
      expect(fiscalYearOf({ year: 2027, month: 12 }, 12)).toEqual({
        endYear: 2027,
        month: 12,
      });
      expect(fiscalYearOf({ year: 2026, month: 7 }, 6)).toEqual({
        endYear: 2027,
        month: 1,
      });
      expect(fiscalYearOf({ year: 2027, month: 6 }, 6)).toEqual({
        endYear: 2027,
        month: 12,
      });
      expect(fiscalYearOf({ year: 2026, month: 10 }, 9)).toEqual({
        endYear: 2027,
        month: 1,
      });
    });
  });

  describe('anticipos (art. 314)', () => {
    const base = {
      priorGrossIncome: 100_000_000,
      priorTaxLiquidated: 3_000_000,
      agricultural: false,
    };

    it('2026, before the reform: the twelfth part of the tax when the effective rate is over 1.5 %', () => {
      const schedule = advanceSchedule({
        ...base,
        fiscalYearEnd: 2026,
        size: 'MICRO',
      });
      expect(schedule.effectiveRate).toBeCloseTo(0.03);
      expect(schedule.instalments).toEqual(Array(12).fill(250_000));
      // The micro exemption is the reform's: it does not reach 2026, and the draft says so.
      expect(schedule.notes.join(' ')).toContain('2027');
    });

    it('1.5 % of the gross income in twelve instalments when the effective rate is 1.5 % or less', () => {
      const schedule = advanceSchedule({
        ...base,
        priorTaxLiquidated: 1_500_000,
        fiscalYearEnd: 2027,
        size: 'GRANDE',
      });
      expect(schedule.instalments).toEqual(Array(12).fill(125_000));
      expect(schedule.legalBasis).toContain('Ley 30-26');
    });

    it('from 2027 a small company pays the whole tax in months 6, 9 and 12 (50/30/20)', () => {
      const schedule = advanceSchedule({
        ...base,
        priorTaxLiquidated: 1_000_000.01,
        fiscalYearEnd: 2027,
        size: 'PEQUENA',
      });
      expect(schedule.instalments[5]).toBe(500_000.01);
      expect(schedule.instalments[8]).toBe(300_000);
      expect(schedule.instalments[11]).toBe(200_000);
      expect(
        schedule.instalments.reduce((sum, amount) => sum + amount, 0),
      ).toBeCloseTo(1_000_000.01, 2);
      expect(schedule.instalments.filter((amount) => amount > 0)).toHaveLength(
        3,
      );
    });

    it('from 2027 micro companies and the agricultural sector pay none', () => {
      expect(
        advanceSchedule({ ...base, fiscalYearEnd: 2027, size: 'MICRO' })
          .instalments,
      ).toEqual(Array(12).fill(0));
      expect(
        advanceSchedule({
          ...base,
          fiscalYearEnd: 2027,
          size: 'GRANDE',
          agricultural: true,
        }).instalments,
      ).toEqual(Array(12).fill(0));
    });
  });

  describe('the draft', () => {
    const dataset = (year: number, month: number): ReturnDataset => ({
      filer: {
        taxId: '131246753',
        legalName: 'Empresa SRL',
        country: 'DO',
        fiscalProfile: {},
      },
      period: {
        year,
        month,
        from: `${year}-${String(month).padStart(2, '0')}-01`,
        to: `${year}-${String(month).padStart(2, '0')}-28`,
      },
      sales: async () => [],
      purchases: async () => [],
      foreignPurchases: async () => [],
      accounts: async () => [],
      journals: async () => [],
      payslips: async () => [],
      employeeEvents: async () => [],
      withholdingsSuffered: async () => [],
      generalTaxRate: async () => 0.18,
    });

    it('states this month’s instalment and the year’s schedule', async () => {
      const result = await incomeTaxAdvances.build(dataset(2027, 6), {
        ingresosBrutosAnterior: '100,000,000.00',
        impuestoLiquidadoAnterior: '1,000,000',
        tamanoEmpresa: 'PEQUENA',
      });
      if (!('file' in result)) throw new Error(JSON.stringify(result));
      const lines = (result.file as string).split('\r\n');
      expect(lines).toContain('—|Cuota a pagar|500000.00');
      expect(lines).toContain(
        '—|Tasa efectiva de tributación (impuesto / ingresos)|1 %',
      );
      expect(lines).toContain('Total|1000000.00');
    });

    it('asks the company size from 2027, and refuses an amount that is not one', async () => {
      expect(
        await incomeTaxAdvances.build(dataset(2027, 1), {
          ingresosBrutosAnterior: '1',
          impuestoLiquidadoAnterior: '1',
        }),
      ).toEqual({
        refusal: {
          messageKey: 'compliance.do.advance_size_required',
          params: { year: 2027 },
        },
      });
      expect(
        await incomeTaxAdvances.build(dataset(2026, 1), {
          ingresosBrutosAnterior: '-5',
          impuestoLiquidadoAnterior: '1',
        }),
      ).toEqual({
        refusal: {
          messageKey: 'compliance.do.advance_amount_invalid',
          params: { option: { messageKey: 'returns.do.option.ingresos_brutos_anterior' } },
        },
      });
    });
  });
});
