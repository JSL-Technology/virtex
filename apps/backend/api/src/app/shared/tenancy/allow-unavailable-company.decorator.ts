import { SetMetadata } from '@nestjs/common';

export const ALLOW_UNAVAILABLE_COMPANY_KEY = 'allowUnavailableCompany';

/**
 * Let a route work while the company the request acts in cannot be served: suspended, closed, in
 * another cell, or moving (`CompanyPlacementGuard`).
 *
 * Reserved for what concerns the person rather than the company. When a company is unavailable, a
 * person can still:
 * - sign in and out;
 * - manage their own factors and sessions;
 * - read the session, which says why the company is unavailable;
 * - see the companies they belong to, and switch to another;
 * - answer an invitation.
 *
 * None of these reads or writes the company's data. Billing is not among them: an operator's
 * suspension is not lifted by paying. The reason is required, as for `@AuthenticatedOnly`, so that
 * the exemption is a sentence someone wrote.
 */
export const AllowUnavailableCompany = (reason: string) => {
  if (!reason?.trim()) throw new Error('@AllowUnavailableCompany needs the reason the route must work for an unavailable company.');
  return SetMetadata(ALLOW_UNAVAILABLE_COMPANY_KEY, reason);
};
