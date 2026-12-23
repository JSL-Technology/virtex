import type { FiscalAssignmentContext } from '../interfaces/fiscal-adapter.interface';

/**
 * Which kind of document a credit or debit note is issued as, by whether the company issues
 * electronically and whether a contingency it declared covers it now (`FiscalContingencyService.
 * paperIssuing`). One rule for the notes of invoices and of the tills:
 *
 *  - An issuer of electronic documents modifies even a pre-printed one with an electronic note: the
 *    paper series is closed to it.
 *  - Under a declared contingency it cannot issue one, so it modifies even an electronic document
 *    with a pre-printed note, as it sells with pre-printed receipts (DO: Decreto 587-24, art. 40.2).
 *  - For anyone else the note follows the series of the document it modifies.
 */
export function noteEmissionOf(paper: {
  declarationRequired: boolean;
  covered: boolean;
}): Pick<FiscalAssignmentContext, 'emissionKind' | 'preferTraditional'> {
  if (!paper.declarationRequired) return { emissionKind: null };
  return paper.covered ? { preferTraditional: true } : { emissionKind: 'ELECTRONIC' };
}
