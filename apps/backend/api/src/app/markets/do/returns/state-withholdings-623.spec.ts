import type { ReturnDataset, ReturnWithholdingSuffered } from '../../contracts';
import { stateWithholdings623 } from './state-withholdings-623';

/**
 * The expected bytes are written from the macro of the DGII's own tool
 * (`FormatoenvioRetencionesEstado623.xls` v1.5.1, `ExportToTextFile`), field by field, independently
 * of the generator: `Rpad`/`Lpad` widths, no separator, every line ended by `Print #`.
 */
describe('DGII 623 — Retenciones del Estado', () => {
  const STATE = '401007551';
  const OTHER_STATE = '430102182';
  const FILER = '131246753';

  const withholding = (overrides: Partial<ReturnWithholdingSuffered> = {}): ReturnWithholdingSuffered => ({
    payerTaxId: STATE,
    payerTaxIdType: 'RNC',
    payerTaxIdCountry: 'DO',
    payerName: 'Ministerio de Prueba',
    payerType: 'GOVERNMENT',
    fiscalNumber: 'E450000000001',
    issueDate: '2026-02-20',
    withheldOn: '2026-03-15',
    incomeTaxWithheld: 500,
    taxWithheld: 0,
    method: 'TRANSFER',
    reference: 'trf-12345',
    bankName: 'Banco de Reservas',
    ...overrides,
  });

  const dataset = (rows: readonly ReturnWithholdingSuffered[], month = 12, filerTaxId = FILER): ReturnDataset => ({
    filer: { taxId: filerTaxId, legalName: 'Proveedor SRL', country: 'DO', taxpayerKind: 'company', fiscalProfile: {} },
    period: { year: 2026, month, from: '2026-01-01', to: '2026-12-31', months: 12 },
    sales: async () => [],
    purchases: async () => [],
    foreignPurchases: async () => [],
    accounts: async () => [],
    journals: async () => [],
    payslips: async () => [],
    employeeEvents: async () => [],
    withholdingsSuffered: async () => rows,
  });

  it('is annual, by the fiscal-year closings the tool offers', () => {
    expect(stateWithholdings623.periodicity).toBe('ANNUAL');
    expect(stateWithholdings623.closingMonths).toEqual([3, 6, 9, 12]);
    expect(stateWithholdings623.tracked).toBe(false);
  });

  it('writes the header and each withholding positionally, every line ended in CRLF', async () => {
    const result = await stateWithholdings623.build(
      dataset([
        withholding(),
        withholding({
          payerTaxId: '430-10218-2',
          payerName: 'Ayuntamiento',
          withheldOn: '2027-01-08',
          fiscalNumber: 'E450000000002',
          incomeTaxWithheld: 250.5,
          method: 'CHECK',
          reference: '000123',
          bankName: 'Banco Popular Dominicano',
        }),
      ]),
      {},
    );
    expect(result.refusal).toBeUndefined();
    expect('records' in result && result.records).toBe(2);
    expect(result.file).toBe(
      '623' + '131246753  ' + '2026' + '3112' + '000000000002' + '0'.repeat(10) + '750.50' + '\r\n' +
        STATE + '202603' + '20260315' + '0'.repeat(13) + '500.00' + '0'.repeat(11) + 'TRF12345' +
        ' '.repeat(6) + 'Transferencia' + ' '.repeat(23) + 'BANCO DE RESERVAS' + '\r\n' +
        OTHER_STATE + '202701' + '20270108' + '0'.repeat(13) + '250.50' + '0'.repeat(13) + '000123' +
        ' '.repeat(13) + 'Cheque' + ' '.repeat(16) + 'BANCO POPULAR DOMINICANO' + '\r\n',
    );
    // 3 + 11 + 4 + 4 + 12 + 16 and 9 + 6 + 8 + 19 + 19 + 19 + 40.
    const [header, detail] = (result.file as string).split('\r\n');
    expect(header).toHaveLength(50);
    expect(detail).toHaveLength(120);
  });

  it('writes the closing the company chose', async () => {
    const result = await stateWithholdings623.build(dataset([withholding()], 6), {});
    expect((result.file as string).slice(14, 22)).toBe('20263006');
  });

  it('declares only what the State withheld as income tax', async () => {
    const result = await stateWithholdings623.build(
      dataset([
        withholding(),
        withholding({ payerType: 'COMPANY', payerTaxId: FILER }),
        withholding({ incomeTaxWithheld: 0, taxWithheld: 90 }),
      ]),
      {},
    );
    expect('records' in result && result.records).toBe(1);
  });

  it('refuses a year with nothing withheld: the tool refuses a file with no record', async () => {
    const result = await stateWithholdings623.build(dataset([withholding({ payerType: 'COMPANY' })]), {});
    expect(result.refusal).toEqual({ messageKey: 'compliance.report_623_nothing_withheld' });
  });

  it('refuses a filer whose RNC fails its check digit', async () => {
    const result = await stateWithholdings623.build(dataset([withholding()], 12, '131190317'), {});
    expect(result.refusal?.messageKey).toBe('compliance.do.report_623_filer_invalid');
  });

  it('names each withholding the tool would reject, by its own column numbers', async () => {
    const result = await stateWithholdings623.build(
      dataset([
        withholding({ fiscalNumber: 'A', payerTaxId: '401007552' }),
        withholding({ fiscalNumber: 'B', method: 'CASH', reference: null }),
        withholding({ fiscalNumber: 'C', bankName: null, reference: 'X'.repeat(20) }),
        withholding({ fiscalNumber: 'D', payerTaxId: FILER }),
      ]),
      {},
    );
    expect(result.refusal).toEqual({
      messageKey: 'compliance.do.report_623_record_incomplete',
      params: {
        count: 4,
        documents: 'A (Ministerio de Prueba: 1); B (Ministerio de Prueba: 5, 6); C (Ministerio de Prueba: 5, 7); D (Ministerio de Prueba: 1)',
      },
    });
  });

  it('knows the State entity by the document the paid invoice froze for it, not by its nine digits (L-8c)', async () => {
    // The same nine digits, frozen as another state's tax number, and a Dominican cédula: neither
    // is the RNC the tool asks for in column 1.
    const result = await stateWithholdings623.build(
      dataset([
        withholding({ fiscalNumber: 'F', payerTaxIdType: 'NIT', payerTaxIdCountry: 'CO' }),
        withholding({ fiscalNumber: 'G', payerTaxId: '00100000017', payerTaxIdType: 'CEDULA' }),
        withholding({ fiscalNumber: 'H', payerTaxId: null, payerTaxIdType: null, payerTaxIdCountry: null }),
      ]),
      {},
    );
    expect(result.refusal).toEqual({
      messageKey: 'compliance.do.report_623_record_incomplete',
      params: { count: 3, documents: 'F (Ministerio de Prueba: 1); G (Ministerio de Prueba: 1); H (Ministerio de Prueba: 1)' },
    });
  });

  it('is named as the DGII\'s tool names it, by the filer\'s RNC, then by the closing month', () => {
    const period = { year: 2026, month: 12, from: '2026-01-01', to: '2026-12-31', months: 12 };
    const filer = { taxId: '131190316', legalName: 'QA', country: 'DO', taxpayerKind: 'company' as const, fiscalProfile: {} };
    expect(stateWithholdings623.fileName(period, { filer, options: {} })).toBe('DGII_623_131190316_202612.txt');
    expect(stateWithholdings623.fileName(period)).toBe('DGII_623_202612.txt');
  });
});
