import type { EntityManager } from 'typeorm';
import { fullNameOf, namesOfCompanyPeople } from '../../shared/tenancy/company-people';

/**
 * Display names of people, by id — what a document shows as "created by" or "posted by". Exposed
 * as a contract so modules do not import the identity entity to print a name.
 *
 * The people of the company the manager acts for, the ones who have since left it included: a
 * document keeps naming who made it (`organization_people_names`, `UserRowSecurity1790201900000`).
 * An id the company never had is absent from the map.
 */
export async function personDisplayNames(
  manager: EntityManager,
  ids: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, string>> {
  const names = await namesOfCompanyPeople(manager, ids);
  return new Map([...names].map(([id, name]) => [id, fullNameOf(name) ?? '']));
}
