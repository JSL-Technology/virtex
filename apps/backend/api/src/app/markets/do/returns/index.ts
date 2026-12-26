import type { MarketReturnFiling } from '../../contracts';
import { purchases606 } from './purchases-606';
import { consumerInvoices607, sales607 } from './sales-607';
import { annulled608 } from './annulled-608';
import { foreign609 } from './foreign-609';
import { novedades, suir } from './social-security';
import { itbisIt1 } from './itbis-it1';
import { stateWithholdings623 } from './state-withholdings-623';
import { withholdingsIr17 } from './withholdings-ir17';
import { payrollIr3 } from './payroll-ir3';
import { incomeTaxAdvances } from './income-tax-advances';
import { incomeTaxIr2 } from './income-tax-ir2';
import { incomeTaxIr1 } from './income-tax-ir1';
import { simplifiedRegimeReturn } from './simplified-regime-return';

/**
 * The DGII's «formatos de envío»: 606 (purchases), 607 (sales), 608 (annulled comprobantes) and
 * 609 (payments abroad), each built from the period's own facts.
 *
 * Every figure comes from a stored, document-level field. Nothing is inferred from a total, because
 * a return derived by arithmetic from an inclusive amount is a guess presented as a declaration.
 */
export const DO_FILINGS: readonly MarketReturnFiling[] = [
  purchases606,
  sales607,
  // The figures typed into the Oficina Virtual beside the 607: its «Resumen de Facturas de Consumo».
  consumerInvoices607,
  annulled608,
  foreign609,
  // The monthly ITBIS return and its Anexo A: a draft of the boxes, typed into the Oficina Virtual.
  itbisIt1,
  // The income tax the company withheld in the month: from suppliers and payments abroad (a draft
  // of the IR-17), and from its employees (a draft to reconcile the IR-3 the SUIR generates).
  withholdingsIr17,
  payrollIr3,
  // What is paid on account of the year's income tax, by art. 314 before and after Ley 30-26.
  incomeTaxAdvances,
  // The year's income-tax return of a company and its tax on assets: a draft of the IR-2 boxes.
  incomeTaxIr2,
  // The year's income-tax return of a persona física with a business: a draft of the IR-1 boxes.
  incomeTaxIr1,
  // The one annual return of a taxpayer under the RST, in place of the ones above.
  simplifiedRegimeReturn,
  // What the State withheld from the company as its supplier, once a fiscal year.
  stateWithholdings623,
  // What the Tesorería de la Seguridad Social is told about the month's payroll.
  novedades,
  suir,
];

export { purchases606, sales607, consumerInvoices607, annulled608, foreign609, itbisIt1, withholdingsIr17, payrollIr3, incomeTaxAdvances, incomeTaxIr2, incomeTaxIr1, simplifiedRegimeReturn, stateWithholdings623, novedades, suir };
export { FORMAT_607_BOXES, CONSUMER_INVOICE_THRESHOLD, incomeTypeDigit } from './sales-607';
export { annulmentCode } from './annulled-608';
export { advanceSchedule, corporateIncomeTaxRate, fiscalYearOf } from './income-tax-advances';
