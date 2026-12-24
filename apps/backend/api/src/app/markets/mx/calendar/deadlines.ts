import { deadlineRule as rule, deadlinesDataset, obligation, staggeredRules } from '../../kit/calendar';

const PROVISIONAL = 'LISR, art. 14; LIVA, art. 5-D; Decreto DOF 26-12-2013, art. 5.1 (días hábiles adicionales por el sexto dígito numérico del RFC)';

/**
 * When each Mexican return is due.
 *
 * Provisional and definitive payments are due on the 17th plus one to five working days, by the
 * sixth digit of the RFC. They are counted from the 17th itself even when nobody works that day: the
 * decree can also be read from the working day after it, and of two readings the earlier one is the
 * one a company cannot be fined for. For the same reason the extension of a payment due on a Friday
 * (CFF, art. 12) is not counted.
 *
 * What each state asks for —the payroll tax above all— is not here: it is another calendar per state.
 */
export const deadlines = deadlinesDataset({
  country: 'MX',
  authority: 'SAT / IMSS',
  obligations: [
    obligation('PAGOS-MENSUALES', 'Pagos provisionales de ISR, definitivos de IVA y retenciones', 'SAT', 'MONTHLY'),
    obligation('DIOT', 'DIOT: operaciones con terceros', 'SAT', 'MONTHLY'),
    obligation('BALANZA', 'Contabilidad electrónica: balanza de comprobación', 'SAT', 'MONTHLY', 'ALL', 'balanza'),
    obligation('BALANZA-CIERRE', 'Contabilidad electrónica: balanza ajustada al cierre', 'SAT', 'ANNUAL', 'ALL', 'balanza'),
    obligation('ANUAL-PM', 'Declaración anual de personas morales', 'SAT', 'ANNUAL', 'COMPANIES'),
    obligation('ANUAL-PF', 'Declaración anual de personas físicas', 'SAT', 'ANNUAL', 'INDIVIDUALS'),
    obligation('IMSS', 'Cuotas obrero patronales (IMSS)', 'IMSS', 'MONTHLY', 'EMPLOYERS'),
    obligation('RCV-INFONAVIT', 'Retiro, cesantía y vejez e INFONAVIT', 'IMSS', 'BIMONTHLY', 'EMPLOYERS'),
  ],
  rules: [
    ...staggeredRules(['1,2', '3,4', '5,6', '7,8', '9,0'], rule('PAGOS-MENSUALES', 'DAY_OF_MONTH', 17, 1, PROVISIONAL, { shift: 'NONE' }), 1),
    rule('DIOT', 'DAY_OF_MONTH', 17, 1, 'LIVA, art. 32, fr. VIII; CFF, art. 12'),
    rule('BALANZA', 'BUSINESS_DAY', 3, 2, 'RMF 2026, regla 2.8.1.6, fr. II: los primeros tres días del segundo mes posterior'),
    rule('BALANZA-CIERRE', 'DAY_OF_MONTH', 20, 4, 'RMF 2026, regla 2.8.1.6, fr. III'),
    rule('ANUAL-PM', 'DAY_OF_MONTH', 31, 3, 'LISR, art. 76, fr. V: dentro de los tres meses siguientes al cierre'),
    rule('ANUAL-PF', 'DAY_OF_MONTH', 30, 4, 'LISR, art. 150'),
    rule('IMSS', 'DAY_OF_MONTH', 17, 1, 'Ley del Seguro Social, art. 39'),
    rule('RCV-INFONAVIT', 'DAY_OF_MONTH', 17, 1, 'Ley del SAR, transitorio sexto; Ley del INFONAVIT, art. 35'),
  ],
  dates: [],
  source: {
    title: 'Código Fiscal de la Federación, art. 12, y las leyes de cada impuesto',
    url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/CFF.pdf',
    legalBasis: 'CFF, art. 12; Decreto DOF 26-12-2013, art. 5.1; RMF 2026',
    publishedOn: null,
  },
  confirmedUntil: '2027-01-31',
  watched: [{ code: 'cff', url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/CFF.pdf', title: 'Código Fiscal de la Federación' }],
  // The first six digits of the RFC are a date; the authority staggers by the last of them.
  staggeredBy: (taxId) => taxId.match(/^[A-ZÑ&]{3,4}(\d{6})/i)?.[1] ?? '',
});
