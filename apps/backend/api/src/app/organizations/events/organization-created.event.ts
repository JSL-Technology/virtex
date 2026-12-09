/** The name `organization.created` is emitted under, after the company's transaction commits. */
export const ORGANIZATION_CREATED = 'organization.created';

/**
 * Published by `OrganizationsService.create` once a company exists (ARQ-01).
 *
 * Declared here, by its publisher, and read by the modules that set up per-company state after
 * the commit (the books, the payment terms). It was declared in accounting's handler, so Identity
 * imported Accounting to publish its own event.
 */
export interface OrganizationCreatedEvent {
  organizationId: string;
  /** The country whose chart of accounts and fiscal setup should be applied. */
  country: string;
}
