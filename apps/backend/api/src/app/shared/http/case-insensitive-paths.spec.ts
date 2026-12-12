import { caseInsensitiveRoutePaths } from './case-insensitive-paths';

describe('caseInsensitiveRoutePaths', () => {
  it('lower-cases a receptor path however the counterparty spelled it', () => {
    expect(caseInsensitiveRoutePaths('/api/einvoicing/do/receptor/131880600/FE/Recepcion/Api/ECF')).toBe(
      '/api/einvoicing/do/receptor/131880600/fe/recepcion/api/ecf',
    );
    expect(caseInsensitiveRoutePaths('/api/EInvoicing/DO/Receptor/131880600/fe/Autenticacion/api/Semilla')).toBe(
      '/api/einvoicing/do/receptor/131880600/fe/autenticacion/api/semilla',
    );
  });

  it('keeps the query string as it came', () => {
    expect(caseInsensitiveRoutePaths('/api/einvoicing/do/receptor/131880600/FE/recepcion/api/ecf?Trace=AbC')).toBe(
      '/api/einvoicing/do/receptor/131880600/fe/recepcion/api/ecf?Trace=AbC',
    );
  });

  it('leaves every other path alone', () => {
    for (const url of ['/api/Invoices/ABC', '/api/einvoicing/received?kind=FISCAL_DOCUMENT', '/api/einvoicing/do/receptor-notes/X/FE']) {
      expect(caseInsensitiveRoutePaths(url)).toBe(url);
    }
  });

  it('folds the accent the standard itself writes once («/fe/recepción/api/ecf»)', () => {
    expect(caseInsensitiveRoutePaths('/api/einvoicing/do/receptor/131880600/fe/recepci%C3%B3n/api/ecf')).toBe(
      '/api/einvoicing/do/receptor/131880600/fe/recepcion/api/ecf',
    );
    expect(caseInsensitiveRoutePaths('/api/einvoicing/do/receptor/131880600/FE/Recepción/api/ECF?x=%C3%B3')).toBe(
      '/api/einvoicing/do/receptor/131880600/fe/recepcion/api/ecf?x=%C3%B3',
    );
  });

  it('never lets decoding change the shape of the path', () => {
    const smuggled = '/api/einvoicing/do/receptor/131880600/fe/recepcion%2F..%2Fadmin/api/ecf';
    expect(caseInsensitiveRoutePaths(smuggled)).toBe(smuggled.toLowerCase());
    const malformed = '/api/einvoicing/do/receptor/131880600/fe/recepci%E0%A4%A/api/ecf';
    expect(caseInsensitiveRoutePaths(malformed)).toBe(malformed.toLowerCase());
  });
});
