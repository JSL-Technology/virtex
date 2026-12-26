import type { EntityManager } from 'typeorm';
import { fullNameOf, namesOfCompanyPeople } from '../shared/tenancy/company-people';

/**
 * Who created or revoked a key or an endpoint, by name: the people of the company the manager acts
 * for, the ones who have left it included (`organization_people_names`).
 */
export async function namesOf(manager: EntityManager, ids: string[]): Promise<Map<string, string>> {
  const names = await namesOfCompanyPeople(manager, ids);
  return new Map([...names].map(([id, name]) => [id, fullNameOf(name) ?? '']));
}
