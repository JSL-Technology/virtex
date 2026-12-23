import type { ReturnSalesRecord } from '../../contracts';

/**
 * The period's comprobantes a DGII sales return declares: every one the dataset holds except
 *
 *  - an annulled one, which is the 608's (paper) or the ANECF's (electronic), not a sale; and
 *  - a note on a comprobante the DGII rejected (QA-03). A rejected e-CF «no se considerará válido»
 *    (Informe Técnico e-CF, §4) and is in no return; a note on it modifies nothing a return holds,
 *    and subtracting it would subtract a sale never declared — base and ITBIS both.
 *
 * The second kind is returned apart, so the generator that leaves it out can say so.
 */
export function declaredSales(sales: readonly ReturnSalesRecord[]): {
  declared: ReturnSalesRecord[];
  onRejected: ReturnSalesRecord[];
} {
  const live = sales.filter((sale) => !sale.annulled);
  return {
    declared: live.filter((sale) => !sale.modifiesRejectedDocument),
    onRejected: live.filter((sale) => sale.modifiesRejectedDocument === true),
  };
}
