import { randomUUID } from 'node:crypto';
import type { ProbeRun } from './probe-run';

/**
 * Two companies and two people, arranged for one run of `verify:rls` or `verify:rls-runtime`, and
 * erased with it (F-43).
 *
 * Both verifiers used to share one fixed pair (`aaaaaaaa-…`, `bbbbbbbb-…`, `a1a1a1a1-…`), written
 * by `verify:rls` with `ON CONFLICT DO NOTHING` and never erased: `verify:rls-runtime` passed only
 * if `verify:rls` had run before it on the same database, and each run cleared the previous run's
 * rows by hand, table by table, as each new check added one. Now each run arranges its own pair,
 * with ids nobody else has, and the run erases it, with every row the checks wrote for it.
 *
 * - `personA` is a member of A and `personB` of B, and of no other company: what a company's reach
 *   over its members' rows is measured by.
 * - `personA` holds a role in each company (`roleOfA`, `roleOfB`), for the principal
 *   `verify:rls-runtime` builds and the invitations B sends.
 * - `personA` has one passkey (`passkeyOfA`), the one `verify:rls-runtime` signs in with.
 */
export interface RlsPair {
  orgA: string;
  orgB: string;
  personA: string;
  personB: string;
  roleOfA: string;
  roleOfB: string;
  passkeyOfA: string;
}

export async function arrangeRlsPair(run: ProbeRun): Promise<RlsPair> {
  const pair: RlsPair = {
    orgA: randomUUID(),
    orgB: randomUUID(),
    personA: randomUUID(),
    personB: randomUUID(),
    roleOfA: randomUUID(),
    roleOfB: randomUUID(),
    passkeyOfA: `cred-rls-${randomUUID()}`,
  };
  const tag = pair.orgA.slice(0, 8);
  await run.arrange(
    `INSERT INTO organizations (id, legal_name, slug, country, timezone, books_language)
     VALUES ($1, 'Empresa A', $3, 'DO', 'America/Santo_Domingo', 'es'), ($2, 'Empresa B', $4, 'DO', 'America/Santo_Domingo', 'es')`,
    [pair.orgA, pair.orgB, `empresa-a-rls-${tag}`, `empresa-b-rls-${tag}`],
  );
  run.adopt(pair.orgA);
  run.adopt(pair.orgB);
  // Probe mailboxes (`.test`, RFC 6761): the erasure takes only those.
  await run.arrange(
    `INSERT INTO users (id, email, "firstName", "lastName") VALUES ($1, $3, 'Persona', 'A'), ($2, $4, 'Persona', 'B')`,
    [
      pair.personA,
      pair.personB,
      `persona-a-rls-${tag}@example.test`,
      `persona-b-rls-${tag}@example.test`,
    ],
  );
  run.adoptPerson(pair.personA);
  run.adoptPerson(pair.personB);
  await run.arrange(
    `INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2), ($3, $4)`,
    [pair.personA, pair.orgA, pair.personB, pair.orgB],
  );
  await run.arrange(
    `INSERT INTO passkeys ("credentialID", "publicKey", counter, transports, "userId", name) VALUES ($1, 'a2V5', 0, 'internal', $2, 'Llave de A')`,
    [pair.passkeyOfA, pair.personA],
  );
  await run.arrange(
    `INSERT INTO roles (id, name, permissions, organization_id) VALUES ($1, 'Lector RLS', 'invoices:read', $2), ($3, 'Contador RLS', 'invoices:read', $4)`,
    [pair.roleOfB, pair.orgB, pair.roleOfA, pair.orgA],
  );
  await run.arrange(
    `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2), ($1, $3)`,
    [pair.personA, pair.roleOfA, pair.roleOfB],
  );
  return pair;
}
