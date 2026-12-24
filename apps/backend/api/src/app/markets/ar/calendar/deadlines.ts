import { deadlineRule as rule, deadlinesDataset, obligation, staggeredRules } from '../../kit/calendar';

const RG_4172 = 'Resolución General (AFIP) 4172, arts. 1 y 2 y anexo: si el día es inhábil, él y los siguientes pasan correlativamente a los hábiles siguientes';
/** By the last digit of the CUIT, its check digit: five groups for the VAT, three for almost all the rest. */
const FIVE = ['0,1', '2,3', '4,5', '6,7', '8,9'];
const THREE = ['0,1,2,3', '4,5,6', '7,8,9'];

/**
 * When each Argentine return is due. The authority names the day of the first group of CUIT endings
 * and the others follow on the next working days, so a holiday moves the whole row.
 *
 * The turnover tax of each province is not here, except the multilateral agreement's advance.
 */
export const deadlines = deadlinesDataset({
  country: 'AR',
  authority: 'ARCA',
  obligations: [
    obligation('AUTONOMOS', 'Aportes de trabajadores autónomos', 'ARCA', 'MONTHLY', 'CHOICE'),
    obligation('F931', 'F.931: aportes y contribuciones de empleadores', 'ARCA', 'MONTHLY', 'EMPLOYERS'),
    obligation('SICORE-2Q', 'SICORE: percepciones, retenciones de la segunda quincena y declaración jurada', 'ARCA', 'MONTHLY', 'CHOICE'),
    obligation('SICORE-1Q', 'SICORE: retenciones de la primera quincena', 'ARCA', 'MONTHLY', 'CHOICE'),
    obligation('IVA', 'IVA: declaración jurada, pago y Libro IVA Digital', 'ARCA', 'MONTHLY'),
    obligation('IIBB-CM', 'Ingresos Brutos, Convenio Multilateral: anticipo (CM03)', 'Comisión Arbitral', 'MONTHLY', 'CHOICE'),
    obligation('MONOTRIBUTO', 'Monotributo: cuota mensual', 'ARCA', 'MONTHLY', 'CHOICE'),
    obligation('MONOTRIBUTO-RECATEGORIZACION', 'Monotributo: recategorización semestral', 'ARCA', 'SEMIANNUAL', 'CHOICE'),
    obligation('GANANCIAS', 'Ganancias de sociedades: declaración jurada', 'ARCA', 'FISCAL_YEAR', 'COMPANIES'),
    obligation('GANANCIAS-PAGO', 'Ganancias de sociedades: pago del saldo', 'ARCA', 'FISCAL_YEAR', 'COMPANIES'),
    obligation('GANANCIAS-ANTICIPO', 'Ganancias de sociedades: anticipo mensual', 'ARCA', 'MONTHLY', 'CHOICE'),
  ],
  rules: [
    ...staggeredRules(THREE, rule('AUTONOMOS', 'DAY_OF_MONTH', 5, 1, RG_4172)),
    ...staggeredRules(THREE, rule('F931', 'DAY_OF_MONTH', 9, 1, 'Resolución General (AFIP) 4172; Resolución General (AFIP) 4186')),
    ...staggeredRules(THREE, rule('SICORE-2Q', 'DAY_OF_MONTH', 9, 1, RG_4172)),
    // Of the same month; in February, a day earlier.
    ...staggeredRules(THREE, rule('SICORE-1Q', 'DAY_OF_MONTH', 21, 0, RG_4172)),
    ...staggeredRules(THREE, rule('SICORE-1Q', 'DAY_OF_MONTH', 20, 0, RG_4172, { months: '2' })),
    ...staggeredRules(FIVE, rule('IVA', 'DAY_OF_MONTH', 18, 1, RG_4172)),
    ...staggeredRules(['0,1,2', '3,4,5', '6,7', '8,9'], rule('IIBB-CM', 'DAY_OF_MONTH', 15, 1, 'Resolución General (Comisión Arbitral) 20/2025')),
    rule('MONOTRIBUTO', 'DAY_OF_MONTH', 20, 0, RG_4172),
    rule('MONOTRIBUTO-RECATEGORIZACION', 'DAY_OF_MONTH', 5, 2, 'Anexo de la Ley 24.977, art. 9; ARCA, recategorización semestral'),
    ...staggeredRules(THREE, rule('GANANCIAS', 'DAY_OF_MONTH', 13, 5, RG_4172)),
    ...staggeredRules(THREE, rule('GANANCIAS-PAGO', 'DAY_OF_MONTH', 13, 5, RG_4172), 1),
    ...staggeredRules(THREE, rule('GANANCIAS-ANTICIPO', 'DAY_OF_MONTH', 13, 0, RG_4172)),
  ],
  dates: [
    { obligation: 'IVA', period: '2026-11', endings: '8,9', dueOn: '2026-12-23', legalBasis: 'Resolución General (ARCA) 5934/2026' },
  ],
  source: {
    title: 'Resolución General (AFIP) 4172: fechas de vencimiento general',
    url: 'https://argentina.gob.ar/normativa/305148_resgral4172_pdf/archivo',
    legalBasis: 'Resolución General (AFIP) 4172 y sus modificaciones',
    publishedOn: '2017-12-27',
  },
  confirmedUntil: '2027-01-31',
  watched: [{ code: 'rg-4172', url: 'https://argentina.gob.ar/normativa/305148_resgral4172_pdf/archivo', title: 'Resolución General 4172' }],
});
