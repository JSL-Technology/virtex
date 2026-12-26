import { randomUUID } from 'node:crypto';
import { User } from '../users/entities/user.entity/user.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { UserOrganization } from '../organizations/entities/user-organization.entity';
import { MembershipService } from '../organizations/services/membership.service';
import { UsersService } from '../users/users.service';
import { CredentialStore } from '../users/persistence/credential-store';
import { PeopleDirectory } from '../users/persistence/people-directory';
import { AuthFacade } from './auth.facade';
import { ImpersonationService } from './services/impersonation.service';
import { TokenService } from './services/token.service';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * F-14. Two sessions were minted from a person's row read without their credentials, and so with
 * token version 0 (`TokenService.buildPayload`): the operator's, restored when they stop
 * impersonating, and the founder's, when a person who already has an account signs up another
 * company. At 01b6b1c9, for a person whose version was 2, both carried 0, and a session whose
 * version is not its person's is refused at its first renewal (`SessionService`, the refresh path).
 * Each session now starts from its person's principal, read as them (`findUserByIdForAuth`).
 */
describeWithDb('the token version a session starts with (F-14)', () => {
  jest.setTimeout(120_000);
  let db: AppRoleHarness;
  let company: string;
  let created: string;
  let facade: AuthFacade;
  const minted: User[] = [];
  const people: string[] = [];
  /** What a case does not reach: each position named by the type it stands for. */
  const unused = {} as never;

  const person = async (name: string) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id, status) VALUES ($1, 'QA', $2, $3, 'ACTIVE') RETURNING id`,
      [name, `qa-token-version-${name}-${randomUUID()}@virtex.test`, company],
    );
    people.push(id);
    return id as string;
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    company = await createTestOrganization(db.admin, 'Versión de token');
    created = await createTestOrganization(db.admin, 'Versión de token, la segunda');
    const cache = { clearUserSession: async () => undefined };
    const membership = new MembershipService(
      db.uow.getRepository(UserOrganization),
      db.uow.getRepository(Organization),
      cache as never,
      { runAfterCommit: async (_manager: unknown, _describe: string, run: () => Promise<unknown>) => run() } as never,
    );
    const users = new UsersService(
      db.uow.getRepository(User),
      db.uow.getRepository(Organization),
      unused, unused, unused, unused, unused, unused,
      db.uow,
      unused,
      membership,
      unused, unused,
      new CredentialStore(db.uow),
      new PeopleDirectory(db.uow),
    );
    // The payload is what a session carries; signing it is not what is in question here.
    const tokens = new TokenService(unused, unused, unused, unused, unused, unused, unused, unused, unused, unused, unused, unused);
    const issuing = { generateAuthResponse: async (user: User) => (minted.push(user), tokens.buildPayload(user)) };
    facade = new AuthFacade(
      { revokeSession: async () => undefined } as never,
      unused,
      unused,
      issuing as never,
      new ImpersonationService(db.uow.getRepository(User), cache as never, membership),
      unused,
      users,
    );
  });

  afterAll(async () => {
    if (!db) return;
    await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [people]);
    await deleteTestOrganizations(db.admin, company, created);
    await db.close();
  });

  it("restores an operator's session at their own version", async () => {
    const operator = await person('operadora');
    const target = await person('suplantada');
    await db.admin.query(`UPDATE user_security SET token_version = 2 WHERE user_id = $1`, [operator]);

    // The impersonated request: the company and the person impersonated.
    const restored = await db.asRequest(company, target, () =>
      facade.stopImpersonation({ id: target, isImpersonating: true, originalUserId: operator } as never),
    );
    expect(restored).toMatchObject({ id: operator, tokenVersion: 2 });
  });

  it('starts the session of a founder who already had an account at their own version', async () => {
    const founder = await person('fundadora');
    await db.admin.query(`UPDATE user_security SET token_version = 2 WHERE user_id = $1`, [founder]);
    await db.admin.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [founder, created]);

    // What the signup hands over once its transaction commits: the founder, in the company created.
    const started = await facade.signInFounder({ id: founder, organizationId: created, organization: { id: created } } as User, '203.0.113.9', 'jest');
    expect(started).toMatchObject({ id: founder, organizationId: created, tokenVersion: 2 });
    expect(minted.at(-1)?.security?.tokenVersion).toBe(2);
  });
});
