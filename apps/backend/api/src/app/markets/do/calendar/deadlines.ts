import { deadlineRule as rule, deadlinesDataset, obligation } from '../../kit/calendar';

const WAITS = '«Si la fecha de presentación es un día festivo, será el próximo día laborable» (DGII, Pago de Impuestos)';
const RST = 'Revista RST 2026 (DGII), fechas límites de declaración y de pago';

/**
 * When each Dominican return is due, as the DGII and the TSS publish it. Every one of them waits for
 * the next working day when its own is not one.
 *
 * The TSS asks for its notification to be paid within the first three working days of the month:
 * the twelve dates of its 2027 calendar are what the suite checks the rule against.
 *
 * The 623 has no day of its own: it has to be sent before the income-tax return, so it carries that
 * one's. What only a few sectors file (casinos, hydrocarbons, telecommunications) is not here.
 */
export const deadlines = deadlinesDataset({
  country: 'DO',
  authority: 'DGII / TSS',
  obligations: [
    obligation('TSS', 'Notificación de pago de la TSS (SUIR)', 'TSS', 'MONTHLY', 'EMPLOYERS', 'suir'),
    obligation('IR-3', 'IR-3: retenciones de asalariados', 'DGII', 'MONTHLY', 'EMPLOYERS', 'IR-3'),
    obligation('IR-17', 'IR-17: otras retenciones y retribuciones complementarias', 'DGII', 'MONTHLY', 'ALL', 'IR-17'),
    obligation('606', 'Formato 606: compras de bienes y servicios', 'DGII', 'MONTHLY', 'ALL', '606'),
    obligation('607', 'Formato 607: ventas de bienes y servicios', 'DGII', 'MONTHLY', 'ALL', '607'),
    obligation('608', 'Formato 608: comprobantes anulados', 'DGII', 'MONTHLY', 'ALL', '608'),
    obligation('609', 'Formato 609: pagos al exterior', 'DGII', 'MONTHLY', 'CHOICE', '609'),
    obligation('IT-1', 'IT-1: declaración y pago del ITBIS', 'DGII', 'MONTHLY', 'ALL', 'IT-1'),
    obligation('SC2', 'SC2: impuesto selectivo al consumo', 'DGII', 'MONTHLY', 'CHOICE'),
    obligation('ANTICIPO-ISR', 'Anticipo del impuesto sobre la renta', 'DGII', 'MONTHLY', 'CHOICE', 'ANTICIPO-ISR'),
    obligation('IR-2', 'IR-2: declaración anual de sociedades', 'DGII', 'FISCAL_YEAR', 'COMPANIES', 'IR-2'),
    obligation('ACT', 'Impuesto sobre los activos', 'DGII', 'FISCAL_YEAR', 'ALL'),
    obligation('623', 'Formato 623: retenciones del Estado', 'DGII', 'FISCAL_YEAR', 'CHOICE', '623'),
    obligation('IR-1', 'IR-1: declaración anual de personas físicas', 'DGII', 'ANNUAL', 'INDIVIDUALS', 'IR-1'),
    obligation('RST', 'Declaración anual del Régimen Simplificado (RST)', 'DGII', 'ANNUAL', 'CHOICE', 'RST'),
    obligation('RST-C1', 'RST: primera cuota', 'DGII', 'ANNUAL', 'CHOICE', 'RST'),
    obligation('RST-C2', 'RST: segunda cuota', 'DGII', 'ANNUAL', 'CHOICE', 'RST'),
    obligation('RST-C3', 'RST: tercera cuota', 'DGII', 'ANNUAL', 'CHOICE', 'RST'),
    obligation('RST-C4', 'RST: cuarta cuota', 'DGII', 'ANNUAL', 'CHOICE', 'RST'),
  ],
  rules: [
    rule('TSS', 'BUSINESS_DAY', 3, 1, 'Ley 87-01, art. 144; calendario de pagos de la TSS: los tres primeros días hábiles del mes'),
    rule('IR-3', 'DAY_OF_MONTH', 10, 1, `Reglamento 139-98, art. 65; ${WAITS}`),
    rule('IR-17', 'DAY_OF_MONTH', 10, 1, `Reglamento 139-98, art. 65; ${WAITS}`),
    ...['606', '607', '608', '609'].map((code) => rule(code, 'DAY_OF_MONTH', 15, 1, `Norma General 07-2018; ${WAITS}`)),
    rule('IT-1', 'DAY_OF_MONTH', 20, 1, `Código Tributario, art. 353; ${WAITS}`),
    rule('SC2', 'DAY_OF_MONTH', 20, 1, `DGII, Pago de Impuestos; ${WAITS}`),
    rule('ANTICIPO-ISR', 'DAY_OF_MONTH', 15, 1, `Código Tributario, art. 314; ${WAITS}`),
    rule('IR-2', 'DAYS_AFTER', 120, 0, `Código Tributario, art. 328; ${WAITS}`),
    rule('ACT', 'DAYS_AFTER', 120, 0, `Código Tributario, art. 404; ${WAITS}`),
    rule('623', 'DAYS_AFTER', 120, 0, 'DGII, Formatos de envío de datos: «debe ser enviado antes de la Declaración Jurada de Impuesto Sobre la Renta»'),
    rule('IR-1', 'DAY_OF_MONTH', 31, 3, `Código Tributario, art. 328; ${WAITS}`),
    rule('RST', 'LAST_BUSINESS_DAY', null, 2, RST),
    rule('RST-C1', 'LAST_BUSINESS_DAY', null, 3, RST),
    rule('RST-C2', 'LAST_BUSINESS_DAY', null, 6, RST),
    rule('RST-C3', 'LAST_BUSINESS_DAY', null, 9, RST),
    rule('RST-C4', 'LAST_BUSINESS_DAY', null, 12, RST),
  ],
  dates: [],
  source: {
    title: 'DGII: fechas de presentación y pago de los impuestos. TSS: calendario de pagos 2027',
    url: 'https://dgii.gov.do/cicloContribuyente/obligacionesTributarias/declaracionPagoImpuestos/Paginas/PagodeImpuesto.aspx',
    legalBasis: 'Código Tributario; Ley 87-01; Norma General 07-2018; Decreto 265-19',
    publishedOn: null,
  },
  confirmedUntil: '2027-01-31',
  watched: [{ code: 'tss-calendario', url: 'https://tss.gob.do/consultas/calendario-de-pagos/', title: 'TSS: calendario de pagos' }],
});
