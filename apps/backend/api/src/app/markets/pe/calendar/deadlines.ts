import { deadlinesDataset, obligation } from '../../kit/calendar';

/**
 * The days SUNAT set for 2026: for each period, the month it is due in and the day of each group of
 * endings of the RUC, in the order of `GROUPS`. The last one is the good-standing taxpayers', who
 * have theirs whatever their number is.
 */
const SCHEDULE: ReadonlyArray<readonly [string, string, readonly number[]]> = [
  ['2026-01', '2026-02', [16, 17, 18, 19, 20, 23, 24]],
  ['2026-02', '2026-03', [16, 17, 18, 19, 20, 23, 24]],
  ['2026-03', '2026-04', [17, 20, 21, 22, 23, 24, 27]],
  ['2026-04', '2026-05', [18, 19, 20, 21, 22, 25, 26]],
  ['2026-05', '2026-06', [15, 16, 17, 18, 19, 22, 23]],
  ['2026-06', '2026-07', [15, 16, 17, 20, 21, 22, 24]],
  ['2026-07', '2026-08', [18, 19, 20, 21, 24, 25, 26]],
  ['2026-08', '2026-09', [15, 16, 17, 18, 21, 22, 23]],
  ['2026-09', '2026-10', [16, 19, 20, 21, 22, 23, 26]],
  ['2026-10', '2026-11', [16, 17, 18, 19, 20, 23, 24]],
  ['2026-11', '2026-12', [17, 18, 21, 22, 23, 24, 28]],
  ['2026-12', '2027-01', [18, 19, 20, 21, 22, 25, 26]],
];
const GROUPS = ['0', '1', '2,3', '4,5', '6,7', '8,9'];
const LEGAL_BASIS = 'Resolución de Superintendencia: cronograma de obligaciones mensuales 2026 (SUNAT)';
const day = (month: string, of: number) => `${month}-${String(of).padStart(2, '0')}`;

/**
 * When each Peruvian monthly return is due. SUNAT publishes a table a year and nothing that could
 * stand in for it, so a year whose table is not loaded has no dates: the console asks for it before
 * the last one here is reached. The annual income-tax return is not here until its own table is.
 */
export const deadlines = deadlinesDataset({
  country: 'PE',
  authority: 'SUNAT',
  obligations: [
    obligation('PDT-621', 'IGV-Renta mensual (formulario 621)', 'SUNAT', 'MONTHLY'),
    obligation('PLAME', 'PLAME: planilla mensual de pagos', 'SUNAT', 'MONTHLY', 'EMPLOYERS'),
    obligation('MENSUAL-BC', 'Obligaciones mensuales de buenos contribuyentes', 'SUNAT', 'MONTHLY', 'CHOICE'),
  ],
  rules: [],
  dates: SCHEDULE.flatMap(([period, month, days]) => [
    ...['PDT-621', 'PLAME'].flatMap((code) =>
      GROUPS.map((endings, index) => ({ obligation: code, period, endings, dueOn: day(month, days[index]), legalBasis: LEGAL_BASIS })),
    ),
    { obligation: 'MENSUAL-BC', period, endings: null, dueOn: day(month, days[GROUPS.length]), legalBasis: LEGAL_BASIS },
  ]),
  source: {
    title: 'SUNAT: cronograma de obligaciones mensuales, ejercicio 2026',
    url: 'https://www.sunat.gob.pe/orientacion/cronogramas/2026/cObligacionMensual2026.html',
    legalBasis: 'Código Tributario, art. 29',
    publishedOn: null,
  },
  confirmedUntil: '2027-01-31',
  watched: [
    {
      code: 'sunat-cronograma',
      url: 'https://www.sunat.gob.pe/orientacion/cronogramas/{comingYear}/cObligacionMensual{comingYear}.html',
      title: 'SUNAT: cronograma de obligaciones mensuales',
      awaited: true,
    },
  ],
});
