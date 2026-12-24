import { deadlineRule as rule, deadlinesDataset, obligation } from '../../kit/calendar';

const BY_LAST_DIGIT = 'Decreto 1625 de 2016, modificado por el Decreto 2229 de 2023: del séptimo al decimosexto día hábil, por el último dígito del NIT';
const LARGE = 'Decreto 1625 de 2016, art. 1.6.1.13.2.11, modificado por el Decreto 2229 de 2023';
/** The last digit of the NIT and the working day of the month it is due on. */
const BUSINESS_DAY_OF = [['1', 7], ['2', 8], ['3', 9], ['4', 10], ['5', 11], ['6', 12], ['7', 13], ['8', 14], ['9', 15], ['0', 16]] as const;
const byLastDigit = (code: string, monthsAfter: number, legalBasis = BY_LAST_DIGIT) =>
  BUSINESS_DAY_OF.map(([endings, day]) => rule(code, 'BUSINESS_DAY', day, monthsAfter, legalBasis, { endings }));

/** Social security goes by the last two digits of the NIT: the first group, the second working day. */
const PILA_GROUPS = [[0, 7], [8, 14], [15, 21], [22, 28], [29, 35], [36, 42], [43, 49], [50, 56], [57, 63], [64, 69], [70, 75], [76, 81], [82, 87], [88, 93], [94, 99]] as const;
const endingsBetween = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => String(from + n).padStart(2, '0')).join(',');

/**
 * When each Colombian return is due. Decreto 2229 de 2023 counts them all in working days of the
 * month, by the last digit of the NIT without its check digit, so the holidays are what makes a year.
 *
 * What each municipality asks for (ICA and its withholding) is not here: it is another calendar per
 * municipality.
 */
export const deadlines = deadlinesDataset({
  country: 'CO',
  authority: 'DIAN',
  obligations: [
    obligation('PILA', 'Aportes a seguridad social (PILA)', 'Ministerio de Salud', 'MONTHLY', 'EMPLOYERS'),
    obligation('NOMINA-ELECTRONICA', 'Documento soporte de pago de nómina electrónica', 'DIAN', 'MONTHLY', 'EMPLOYERS'),
    obligation('350', 'Formulario 350: retención en la fuente', 'DIAN', 'MONTHLY'),
    obligation('300-BIMESTRAL', 'Formulario 300: IVA bimestral', 'DIAN', 'BIMONTHLY', 'CHOICE'),
    obligation('300-CUATRIMESTRAL', 'Formulario 300: IVA cuatrimestral', 'DIAN', 'FOUR_MONTHLY', 'CHOICE'),
    obligation('110', 'Formulario 110: renta de personas jurídicas y primera cuota', 'DIAN', 'ANNUAL', 'COMPANIES'),
    obligation('110-C2', 'Renta de personas jurídicas: segunda cuota', 'DIAN', 'ANNUAL', 'COMPANIES'),
    obligation('110-GC-C1', 'Renta de grandes contribuyentes: primera cuota', 'DIAN', 'ANNUAL', 'CHOICE'),
    obligation('110-GC', 'Renta de grandes contribuyentes: declaración y segunda cuota', 'DIAN', 'ANNUAL', 'CHOICE'),
    obligation('110-GC-C3', 'Renta de grandes contribuyentes: tercera cuota', 'DIAN', 'ANNUAL', 'CHOICE'),
  ],
  rules: [
    ...PILA_GROUPS.map(([from, to], index) =>
      rule('PILA', 'BUSINESS_DAY', index + 2, 1, 'Decreto 780 de 2016, art. 3.2.2.1, modificado por el Decreto 1990 de 2016', { endings: endingsBetween(from, to) }),
    ),
    rule('NOMINA-ELECTRONICA', 'DAY_OF_MONTH', 10, 1, 'Resolución DIAN 000013 de 2021: los diez primeros días del mes siguiente', { shift: 'NONE' }),
    ...byLastDigit('350', 1),
    ...byLastDigit('300-BIMESTRAL', 1),
    ...byLastDigit('300-CUATRIMESTRAL', 1),
    ...byLastDigit('110', 5),
    ...byLastDigit('110-C2', 7),
    ...byLastDigit('110-GC-C1', 2, LARGE),
    ...byLastDigit('110-GC', 4, LARGE),
    ...byLastDigit('110-GC-C3', 6, LARGE),
  ],
  dates: [],
  source: {
    title: 'Decreto 2229 de 2023: plazos para declarar y pagar',
    url: 'https://normograma.dian.gov.co/dian/compilacion/docs/decreto_2229_2023.htm',
    legalBasis: 'Decreto 1625 de 2016, sección 1.6.1.13.2; Decreto 2229 de 2023; Decreto 780 de 2016, art. 3.2.2.1',
    publishedOn: '2023-12-22',
  },
  confirmedUntil: '2027-01-31',
  watched: [{ code: 'decreto-2229', url: 'https://normograma.dian.gov.co/dian/compilacion/docs/decreto_2229_2023.htm', title: 'DIAN: Decreto 2229 de 2023, texto vigente' }],
  // The NIT is kept with its check digit, and the deadlines go by the digit before it.
  staggeredBy: (taxId) => taxId.slice(0, -1),
});
