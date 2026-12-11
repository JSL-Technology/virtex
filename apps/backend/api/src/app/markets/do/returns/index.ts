import type { MarketReturnFiling } from '../../contracts';
import { purchases606 } from './purchases-606';
import { consumerInvoices607, sales607 } from './sales-607';
import { annulled608 } from './annulled-608';
import { foreign609 } from './foreign-609';
import { novedades, suir } from './social-security';
import { itbisIt1 } from './itbis-it1';
import { stateWithholdings623 } from './state-withholdings-623';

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
  // What the State withheld from the company as its supplier, once a fiscal year.
  stateWithholdings623,
  // What the Tesorería de la Seguridad Social is told about the month's payroll.
  novedades,
  suir,
];

export { purchases606, sales607, consumerInvoices607, annulled608, foreign609, itbisIt1, stateWithholdings623, novedades, suir };
export { FORMAT_607_BOXES, CONSUMER_INVOICE_THRESHOLD, incomeTypeDigit } from './sales-607';
export { annulmentCode } from './annulled-608';
