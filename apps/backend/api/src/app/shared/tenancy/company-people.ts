/**
 * The names of a company's people, past and present (`UserRowSecurity1790201900000`).
 *
 * A company's records name who wrote them — the audit trail, approvals, collection activities,
 * adjustments, books, keys — and many of those people have since left it. A company sees the rows of
 * its home people and its members (`users_company_people`); of everyone it has ever had, it sees the
 * name and nothing else, through `organization_people_names`, which reads the never-deleted ledger
 * `organization_people`. Asked in the company's unit of work: outside one the function refuses.
 *
 * One query per batch of ids. An id the company never had is simply absent from the answer, exactly
 * as a person deleted since would be.
 */
export interface PersonName {
  readonly firstName: string;
  readonly lastName: string;
}

/** What answers SQL: the unit of work, a transaction's manager, a query runner's. */
export interface QueriesSql {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

export async function namesOfCompanyPeople(db: QueriesSql, ids: Iterable<string | null | undefined>): Promise<Map<string, PersonName>> {
  const wanted = [...new Set([...ids].filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (wanted.length === 0) return new Map();
  const rows = (await db.query(
    `SELECT id, first_name AS "firstName", last_name AS "lastName" FROM public.organization_people_names($1::uuid[])`,
    [wanted],
  )) as Array<{ id: string; firstName: string | null; lastName: string | null }>;
  return new Map(rows.map((row) => [row.id, { firstName: row.firstName ?? '', lastName: row.lastName ?? '' }]));
}

/** A person as a company's records show them: who, and what they are called. */
export interface NamedPerson extends PersonName {
  readonly id: string;
}

/** `namesOfCompanyPeople`, each name carrying its id: what a row's `owner` or `proposer` shows. */
export async function namedCompanyPeople(db: QueriesSql, ids: Iterable<string | null | undefined>): Promise<Map<string, NamedPerson>> {
  const names = await namesOfCompanyPeople(db, ids);
  return new Map([...names].map(([id, name]) => [id, { id, ...name }]));
}

/** «First Last», trimmed; `null` for nobody, or for a name that is empty. */
export function fullNameOf(name: PersonName | undefined): string | null {
  if (!name) return null;
  const full = `${name.firstName} ${name.lastName}`.trim();
  return full.length > 0 ? full : null;
}
