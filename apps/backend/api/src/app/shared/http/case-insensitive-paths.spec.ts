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
});
