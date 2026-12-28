import type { FiscalSubmissionStatusValue } from '@virtex/shared/types';
import type { VxTone } from '../components/badge';

/**
 * What a document's status with its authority MEANS, as a tone: settled, waiting, wrong.
 *
 * One table for every screen that shows it — an invoice, a purchase the company documented itself,
 * their lists — so the same status never reads as a problem on one screen and as a detail on another.
 */
export function submissionTone(status: FiscalSubmissionStatusValue): VxTone {
  switch (status) {
    case 'ACCEPTED':
      return 'ok';
    case 'ACCEPTED_WITH_OBSERVATIONS':
    case 'CONTINGENCY':
    case 'NOT_CONFIGURED':
    case 'UNKNOWN':
      return 'warning';
    case 'REJECTED':
    case 'ERROR':
      return 'danger';
    case 'SENT':
      return 'info';
    default:
      return 'draft';
  }
}

/** The authority settled it: nothing more is waited for. */
export function isSettled(status: FiscalSubmissionStatusValue): boolean {
  return status === 'ACCEPTED' || status === 'ACCEPTED_WITH_OBSERVATIONS' || status === 'REJECTED' || status === 'WITHDRAWN';
}
