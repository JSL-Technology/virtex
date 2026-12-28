import { isOneOf, UNSETTLED_SUBMISSION_STATUSES } from '@virtex/shared/types';

/**
 * Where an electronic ticket stands with its authority, as the journal shows it (QA-06).
 *
 * The till's E310000000003 failed on every attempt while the journal said only «Cobrada»: nothing
 * on any screen showed it. A ticket the authority has not settled now says so — still on its way,
 * or failing — and one it rejected or never received names that cause instead (QA-05). Accepted,
 * withdrawn, or with no electronic document, the ticket shows nothing more.
 */
export type FiscalStanding = 'pending' | 'error';

export function fiscalStandingOf(sale: { fiscalStatus?: string | null; fiscalCause?: string | null }): FiscalStanding | null {
  // Rejected or never received: its cause is shown, with what can be done.
  if (sale.fiscalCause) return null;
  if (!sale.fiscalStatus) return null;
  if (sale.fiscalStatus === 'ERROR') return 'error';
  return isOneOf(UNSETTLED_SUBMISSION_STATUSES, sale.fiscalStatus) ? 'pending' : null;
}
