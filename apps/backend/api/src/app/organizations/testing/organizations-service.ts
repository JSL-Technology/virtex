import { testDouble } from '../../common/testing/test-double';
import { OrganizationsService } from '../organizations.service';

type Parameter<I extends number> = ConstructorParameters<typeof OrganizationsService>[I];

/** What `OrganizationsService` is built with, by the name it gives each in its constructor. */
export interface OrganizationsServiceCollaborators {
  organizationRepository: Parameter<0>;
  subsidiaryRepository: Parameter<1>;
  saasService: Parameter<2>;
  provisioning: Parameter<3>;
  fiscalRegions: Parameter<4>;
  membershipService: Parameter<5>;
  controlPlane: Parameter<6>;
  subscriptions: Parameter<7>;
}

/** For each collaborator a test gives, the members it gives: a double, or the real object. */
export type OrganizationsServiceDoubles = {
  [K in keyof OrganizationsServiceCollaborators]?: Partial<{ [M in keyof OrganizationsServiceCollaborators[K]]: unknown }>;
};

/**
 * Test fixture: an `OrganizationsService` built by its own constructor, with what the test gives it.
 *
 * Every collaborator the test does not give is a `testDouble` with no members: the scenario that
 * reaches it fails naming it, where a positional `{} as never` answered `undefined`. A collaborator
 * the constructor adds, drops or retypes changes this file, and the compiler then points at each
 * test that gave it something it no longer is — instead of every later argument shifting by one.
 */
export function organizationsServiceWith(given: OrganizationsServiceDoubles = {}): OrganizationsService {
  const part = <K extends keyof OrganizationsServiceCollaborators>(name: K): OrganizationsServiceCollaborators[K] =>
    testDouble<OrganizationsServiceCollaborators[K]>(name, given[name] ?? {});
  return new OrganizationsService(
    part('organizationRepository'),
    part('subsidiaryRepository'),
    part('saasService'),
    part('provisioning'),
    part('fiscalRegions'),
    part('membershipService'),
    part('controlPlane'),
    part('subscriptions'),
  );
}
