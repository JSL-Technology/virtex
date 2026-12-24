import { deadlineRule as rule, deadlinesDataset, obligation } from '../../kit/calendar';

const BY_NINTH_DIGIT = 'Reglamento a la LRTI, arts. 72, 102 y 158; si cae en feriado, el siguiente día hábil, o el último hábil del mes si aquel es del mes siguiente';
/** The ninth digit of the RUC and the day of the month it is due on. */
const DAY_OF = [['1', 10], ['2', 12], ['3', 14], ['4', 16], ['5', 18], ['6', 20], ['7', 22], ['8', 24], ['9', 26], ['0', 28]] as const;
const byNinthDigit = (code: string, monthsAfter: number) =>
  DAY_OF.map(([endings, day]) => rule(code, 'DAY_OF_MONTH', day, monthsAfter, BY_NINTH_DIGIT, { endings, shift: 'NEXT_WITHIN_MONTH' }));

/** When each Ecuadorian return is due: by the ninth digit of the RUC, without ever leaving its month. */
export const deadlines = deadlinesDataset({
  country: 'EC',
  authority: 'SRI',
  obligations: [
    obligation('IESS', 'Planillas de aportes al IESS', 'IESS', 'MONTHLY', 'EMPLOYERS'),
    obligation('104', 'Formulario 104: IVA mensual', 'SRI', 'MONTHLY'),
    obligation('103', 'Formulario 103: retenciones en la fuente de renta', 'SRI', 'MONTHLY'),
    obligation('104-SEMESTRAL', 'Formulario 104: IVA semestral', 'SRI', 'SEMIANNUAL', 'CHOICE'),
    obligation('101', 'Formulario 101: impuesto a la renta de sociedades', 'SRI', 'ANNUAL', 'COMPANIES'),
    obligation('102', 'Formulario 102: impuesto a la renta de personas naturales', 'SRI', 'ANNUAL', 'INDIVIDUALS'),
  ],
  rules: [
    // The fifteenth of the month, and the authority says nothing of a day nobody works: the one before.
    rule('IESS', 'DAY_OF_MONTH', 15, 1, 'Ley de Seguridad Social, art. 73', { shift: 'PREVIOUS' }),
    ...byNinthDigit('104', 1),
    ...byNinthDigit('103', 1),
    ...byNinthDigit('104-SEMESTRAL', 1),
    ...byNinthDigit('101', 4),
    ...byNinthDigit('102', 3),
  ],
  dates: [],
  source: {
    title: 'SRI: calendario de responsabilidades tributarias',
    url: 'https://www.sri.gob.ec/calendario-responsabilidades-tributarias',
    legalBasis: 'Reglamento para la aplicación de la Ley de Régimen Tributario Interno, arts. 72, 102 y 158',
    publishedOn: null,
  },
  confirmedUntil: '2027-01-31',
  watched: [{ code: 'sri-calendario', url: 'https://www.sri.gob.ec/calendario-responsabilidades-tributarias', title: 'SRI: calendario tributario' }],
  staggeredBy: (taxId) => taxId.slice(0, 9),
});
