import type { HttpException } from '@nestjs/common';
import type { CompanyUnavailableReason } from '@virtex/shared/types';
import { ForbiddenError, MisdirectedRequestError, ServiceUnavailableError } from '../../i18n/localized.exception';

// The rule itself is the platform's, shared with the loop every scheduled job runs through.
export { availabilityOf, AVAILABLE, type CompanyPlacement } from '../../shared/tenancy/placement';

/** How long a client is told to wait while a company's data is being moved to another cell. */
export const MOVING_RETRY_AFTER_SECONDS = 60;

/** The catalogue key a refusal for `reason` is worded with. */
export function unavailableMessageKey(reason: CompanyUnavailableReason): string {
  return `organizations.unavailable.${reason}`;
}

/**
 * The refusal of a request to an unavailable company, with the status that tells the truth about it:
 * - **503** while it moves, or when the cell is closed: temporary for this company, retry later;
 * - **421** when it lives in another cell: this server cannot answer for it (RFC 9110 §15.5.20);
 * - **403** otherwise: suspended or closed, nothing the request can change.
 */
export function refusalFor(reason: CompanyUnavailableReason): HttpException {
  const key = unavailableMessageKey(reason);
  switch (reason) {
    case 'tenant_moving':
    case 'cell_closed':
      return new ServiceUnavailableError(key);
    case 'other_cell':
      return new MisdirectedRequestError(key);
    default:
      return new ForbiddenError(key);
  }
}

