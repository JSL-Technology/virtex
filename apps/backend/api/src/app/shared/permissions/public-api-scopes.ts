import { PERMISSIONS } from './index';

/**
 * What an API key may be granted: the permissions of the public API's routes, and nothing else.
 *
 * The same words the roles use, so a key reads as what it is — a slice of a person's rights — and
 * there is no second vocabulary to keep in step. A permission enters this list with the public
 * route that needs it; `public-api-surface.spec.ts` compares the two.
 */
export const PUBLIC_API_SCOPES = [
  PERMISSIONS.CUSTOMERS_VIEW,
  PERMISSIONS.CUSTOMERS_CREATE,
  PERMISSIONS.CUSTOMERS_EDIT,
  PERMISSIONS.PRODUCTS_VIEW,
  PERMISSIONS.INVOICES_VIEW,
  PERMISSIONS.INVOICES_CREATE,
] as const;

export type PublicApiScope = (typeof PUBLIC_API_SCOPES)[number];
