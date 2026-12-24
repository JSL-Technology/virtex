import { deadlineRule as rule, deadlinesDataset, obligation } from '../../kit/calendar';

const F29 = 'DL 825, art. 64; Código Tributario, art. 36; SII, preguntas frecuentes 001_130_1060 y 001_130_4485';

/**
 * When each Chilean return is due. Form 29 has three deadlines and which one is a company's depends
 * on how it files: an electronic issuer that declares and pays online —every company that invoices
 * with the product— has until the 20th; a return with no payment, until the 28th; any other, the 12th.
 */
export const deadlines = deadlinesDataset({
  country: 'CL',
  authority: 'SII',
  obligations: [
    obligation('PREVIRED', 'Cotizaciones previsionales (pago electrónico)', 'Previred', 'MONTHLY', 'EMPLOYERS'),
    obligation('F29', 'Formulario 29: IVA, PPM y retenciones (facturador electrónico, por internet)', 'SII', 'MONTHLY'),
    obligation('F29-GENERAL', 'Formulario 29: plazo general', 'SII', 'MONTHLY', 'CHOICE'),
    obligation('F29-SIN-PAGO', 'Formulario 29: sin movimiento o sin pago, por internet', 'SII', 'MONTHLY', 'CHOICE'),
    obligation('F22', 'Formulario 22: declaración anual de renta', 'SII', 'ANNUAL'),
  ],
  rules: [
    // The electronic payment stays open on the day itself, whatever day of the week it is.
    rule('PREVIRED', 'DAY_OF_MONTH', 13, 1, 'DL 3.500, art. 19; Superintendencia de Pensiones', { shift: 'NONE' }),
    rule('F29', 'DAY_OF_MONTH', 20, 1, F29, { closedWith: 'BANK' }),
    rule('F29-GENERAL', 'DAY_OF_MONTH', 12, 1, F29, { closedWith: 'BANK' }),
    // The authority gives the next working day to a return with a payment, and says nothing of one without.
    rule('F29-SIN-PAGO', 'DAY_OF_MONTH', 28, 1, F29, { shift: 'NONE' }),
    rule('F22', 'DAY_OF_MONTH', 30, 4, 'Ley sobre Impuesto a la Renta, art. 69', { closedWith: 'BANK' }),
  ],
  dates: [],
  source: {
    title: 'SII: plazos del Formulario 29',
    url: 'https://www.sii.cl/preguntas_frecuentes/impuestos_mensuales/001_130_1060.htm',
    legalBasis: 'DL 825, art. 64; Código Tributario, art. 36',
    publishedOn: '2025-06-17',
  },
  confirmedUntil: '2027-01-31',
  watched: [{ code: 'sii-f29', url: 'https://www.sii.cl/preguntas_frecuentes/impuestos_mensuales/001_130_1060.htm', title: 'SII: plazo del Formulario 29' }],
});
