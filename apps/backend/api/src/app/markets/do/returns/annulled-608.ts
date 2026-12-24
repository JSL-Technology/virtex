import type { MarketReturnFiling, ReturnDataset } from '../../contracts';
import { electronicIssuerDispensation } from './electronic-issuer-dispensation';
import { simplifiedRegimeDispensation } from './simplified-regime-dispensation';
import { compactDate, fileName, fileOf } from './formats';

/**
 * 608 — Comprobantes anulados.
 *
 * A fiscal number that was assigned and then annulled must be declared, or the DGII sees a gap in
 * the taxpayer's numbering and asks about it. A comprobante a credit note reversed is not annulled:
 * it stays in the 607 and its note is the record of the reversal.
 */
/** «Tipo de anulación», as the DGII's 608 instructivo lists it (01–10). */
export const ANNULMENT_TYPES = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'] as const;

export const annulled608: MarketReturnFiling = {
  code: '608',
  labelKey: 'returns.do.608',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: true,
  dispensation: (facts) => simplifiedRegimeDispensation('608', facts) ?? electronicIssuerDispensation('608', facts),
  dispensationReadsSales: true,
  options: [
    // For a comprobante voided before the product recorded the DGII's code, whose reason does not
    // name one of the ten: the person filing states it, the product does not guess it.
    { name: 'tipoAnulacion', labelKey: 'returns.do.option.tipo_anulacion', kind: 'CHOICE', values: ANNULMENT_TYPES, required: false },
  ],
  async build(dataset: ReturnDataset, options: Readonly<Record<string, string>>) {
    // Paper NCFs only: the DGII's tool accepts a number of 11 or 19 characters in the series A, B, P
    // or Q, and nothing else. An unused e-NCF is annulled with the ANECF (`einvoicing`), and an
    // accepted e-CF is corrected with a credit note (Norma General 01-2020, art. 12): neither is
    // a line of the 608.
    const annulled = (await dataset.sales()).filter((sale) => sale.annulled && !/^E/i.test(sale.fiscalNumber));
    const stated = options['tipoAnulacion'] || null;
    const coded = annulled.map((sale) => ({
      sale,
      // The code chosen when it was annulled (FAC-INV-05); for one voided before the product
      // recorded one, the code its reason names, or the one stated for this filing.
      code: sale.annulmentCode ?? annulmentCode(sale.annulmentReason) ?? stated,
    }));
    const uncoded = coded.filter((entry) => !entry.code);
    if (uncoded.length > 0) {
      return {
        refusal: {
          messageKey: 'compliance.report_608_annulment_type_missing',
          params: { count: uncoded.length, documents: uncoded.slice(0, 10).map(({ sale }) => `${sale.fiscalNumber} (${sale.annulmentReason ?? '—'})`).join('; ') },
        },
      };
    }
    const rows = coded.map(({ sale, code }) => [sale.fiscalNumber, compactDate(sale.issueDate), code].join('|'));
    return fileOf('608', dataset.filer.taxId, dataset.period, rows);
  },
  fileName: (period, context) => fileName('608', period, context?.filer.taxId),
};

/**
 * The DGII «Tipo de anulación» a reason's words name, or null.
 *
 * Only where the words are the catalogue's own: a code the taxpayer never chose is a declaration
 * they never made. An earlier version answered `06` for anything else, calling it «otros», but `06`
 * is «Devolución de productos» and the catalogue has no «otros»; it also coded a duplicate as `03`
 * and a cancellation as `05` («Cambio de productos»).
 */
export function annulmentCode(reason: string | null | undefined): string | null {
  const text = (reason ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const rules: ReadonlyArray<[RegExp, string]> = [
    [/deterior/, '01'],
    [/error(es)? de impresion/, '02'],
    [/impresion defectuosa|defectuos/, '03'],
    [/correccion|informacion/, '04'],
    [/cambio de producto/, '05'],
    [/devolucion/, '06'],
    [/omision/, '07'],
    [/secuencia/, '08'],
    [/cese de operacion/, '09'],
    [/perdida|hurto|robo|extravi/, '10'],
  ];
  const matches = rules.filter(([pattern]) => pattern.test(text)).map(([, code]) => code);
  // Two codes named at once is not one the taxpayer chose either.
  return matches.length === 1 ? matches[0] : null;
}
