import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { isTrustedPushEndpoint } from './push-endpoint';
import { SubscribePushDto } from './dto/push-subscription.dto';
import { PushNotificationsController } from './push-notifications.controller';
import { PushSubscription } from './entities/push-subscription.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { AuthenticatedUser } from '../security/principal';

/**
 * PLT-NOT-01 (audit 2026-11-07): `POST /push/subscribe` had no DTO, so the whitelist did not apply;
 * `create({ ...body })` + `save()` treated a body `id` as "update that row" and one user took over
 * another's subscription; and the endpoint — which the server POSTs to on every notification — was
 * any URL at all.
 */
const FCM = 'https://fcm.googleapis.com/fcm/send/dQw4w9WgXcQ:APA91bH-test-endpoint';
const KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};

// The application's global pipe, with the options main.ts installs.
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = (body: unknown) => pipe.transform(body, { type: 'body', metatype: SubscribePushDto });

describe('push endpoint policy', () => {
  it.each([
    FCM,
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABk',
    'https://web.push.apple.com/QGuQyavXutnMH',
    'https://db5p.notify.windows.com/w/?token=abc',
  ])('accepts a browser push service: %s', (url) => expect(isTrustedPushEndpoint(url)).toBe(true));

  it.each([
    'http://fcm.googleapis.com/fcm/send/x', // not https
    'https://169.254.169.254/latest/meta-data/', // cloud metadata
    'https://localhost:3000/api/v1/admin',
    'https://fcm.googleapis.com.evil.example/x', // suffix trick
    'https://user:pass@fcm.googleapis.com/x', // credentials
    'https://fcm.googleapis.com:8443/x', // other port
    'https://evil.notify.windows.com.example/x',
    'javascript:alert(1)',
    `https://fcm.googleapis.com/${'a'.repeat(2100)}`,
  ])('refuses anything else: %s', (url) => expect(isTrustedPushEndpoint(url)).toBe(false));
});

describe('subscribe DTO', () => {
  it('accepts exactly what PushSubscription.toJSON() sends', async () => {
    await expect(validate({ endpoint: FCM, expirationTime: null, keys: KEYS })).resolves.toBeInstanceOf(SubscribePushDto);
  });

  it('rejects an id, a userId, or an endpoint that is not a push service', async () => {
    await expect(validate({ id: '00000000-0000-4000-8000-000000000001', endpoint: FCM, keys: KEYS })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate({ userId: 'someone', endpoint: FCM, keys: KEYS })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate({ endpoint: 'https://169.254.169.254/', keys: KEYS })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate({ endpoint: FCM, keys: { p256dh: 'not base64url!', auth: KEYS.auth } })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate({ endpoint: FCM })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describeWithDb('push subscriptions in the database', () => {
  // AUDIT-005: `ds` is the application role (RLS on), `admin` writes the fixtures. AUDIT-008: a
  // subscription is its person's; the controller runs as a request does, in the person's unit of work.
  let db: AppRoleHarness;
  let admin: DataSource;
  let controller: PushNotificationsController;
  let company: string;
  let otherCompany: string;
  const users: string[] = [];

  const user = async (memberOf?: string, suspended = false) => {
    const [{ id }] = await admin.query(`SELECT gen_random_uuid() AS id`);
    await admin.query(`INSERT INTO users (id, email, "firstName", "lastName", status) VALUES ($1, $2, 'QA', 'Push', 'ACTIVE')`, [id, `qa-push-${id}@virtex.test`]);
    if (memberOf) {
      await admin.query(`INSERT INTO user_organizations (user_id, organization_id, suspended_at) VALUES ($1, $2, $3)`, [
        id,
        memberOf,
        suspended ? new Date() : null,
      ]);
    }
    users.push(id);
    return { id } as AuthenticatedUser;
  };
  const subscribe = (person: AuthenticatedUser, endpoint: string) =>
    db.asPerson(person.id, () => controller.subscribe({ endpoint, keys: KEYS } as SubscribePushDto));
  const unsubscribe = (person: AuthenticatedUser, endpoint: string) =>
    db.asPerson(person.id, () => controller.unsubscribe({ endpoint }, person));
  const owners = (endpoints: string[]): Promise<Array<{ endpoint: string; userId: string }>> =>
    admin.query(`SELECT endpoint, "userId" FROM push_subscription WHERE endpoint = ANY($1) ORDER BY endpoint`, [endpoints]);
  /** Where a company's job would push a notice for `recipient`. */
  const reachable = (asCompany: string, recipient: AuthenticatedUser) =>
    db
      .asTenant(asCompany, (manager) => manager.query(`SELECT endpoint FROM public.push_endpoints_of($1)`, [recipient.id]))
      .then((rows: Array<{ endpoint: string }>) => rows.map((r) => r.endpoint));

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ admin } = db);
    company = await createTestOrganization(admin, 'Push');
    otherCompany = await createTestOrganization(admin, 'Push ajena');
    controller = new PushNotificationsController(db.uow.getRepository(PushSubscription));
  });

  afterAll(async () => {
    if (users.length) await admin.query(`DELETE FROM users WHERE id = ANY($1)`, [users]);
    if (otherCompany) await admin.query(`DELETE FROM organizations WHERE id = $1`, [otherCompany]);
    await dropTestOrganization(admin, company);
    await db?.close();
  });

  it('one row per endpoint, owned by whoever last subscribed that browser; nobody else is touched', async () => {
    const alice = await user();
    const bob = await user();
    const aliceEndpoint = `${FCM}-alice-${Date.now()}`;
    const bobEndpoint = `${FCM}-bob-${Date.now()}`;

    await subscribe(alice, aliceEndpoint);
    await subscribe(bob, bobEndpoint);
    await subscribe(bob, bobEndpoint); // re-subscribe: still one row

    await expect(owners([aliceEndpoint, bobEndpoint])).resolves.toEqual([
      { endpoint: aliceEndpoint, userId: alice.id },
      { endpoint: bobEndpoint, userId: bob.id },
    ]);

    // Bob cannot remove Alice's subscription by naming her endpoint.
    await unsubscribe(bob, aliceEndpoint);
    const [{ n }] = await admin.query(`SELECT count(*)::int AS n FROM push_subscription WHERE endpoint = $1`, [aliceEndpoint]);
    expect(n).toBe(1);
    // Alice can.
    await unsubscribe(alice, aliceEndpoint);
    await expect(owners([aliceEndpoint])).resolves.toEqual([]);
  });

  it("moves a browser to whoever signs in on it, without anyone reading another person's keys", async () => {
    const alice = await user();
    const bob = await user();
    const shared = `${FCM}-shared-${Date.now()}`;
    await subscribe(alice, shared);
    await subscribe(bob, shared);
    await expect(owners([shared])).resolves.toEqual([{ endpoint: shared, userId: bob.id }]);

    // Each person sees only their own subscriptions, and nothing is visible with no one claimed.
    const seen = (person: AuthenticatedUser) =>
      db.asPerson(person.id, (manager) => manager.query(`SELECT "userId" FROM push_subscription WHERE endpoint = $1`, [shared]));
    await expect(seen(bob)).resolves.toEqual([{ userId: bob.id }]);
    await expect(seen(alice)).resolves.toEqual([]);
    await expect(db.app.query(`SELECT count(*)::int AS n FROM push_subscription WHERE endpoint = $1`, [shared])).resolves.toEqual([{ n: 0 }]);
    // The application writes no subscription directly: only through the claim, for the person acting.
    await expect(
      db.asPerson(alice.id, (manager) =>
        manager.query(`INSERT INTO push_subscription (endpoint, p256dh, auth, "userId") VALUES ($1, 'x', 'y', $2)`, [`${shared}-direct`, alice.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("reaches a company's members' browsers from its jobs, and nobody else's", async () => {
    const member = await user(company);
    const suspended = await user(company, true);
    const outsider = await user(otherCompany);
    const stamp = Date.now();
    await subscribe(member, `${FCM}-member-${stamp}`);
    await subscribe(suspended, `${FCM}-suspended-${stamp}`);
    await subscribe(outsider, `${FCM}-outsider-${stamp}`);

    await expect(reachable(company, member)).resolves.toEqual([`${FCM}-member-${stamp}`]);
    await expect(reachable(company, suspended)).resolves.toEqual([]);
    await expect(reachable(company, outsider)).resolves.toEqual([]);
    await expect(reachable(otherCompany, outsider)).resolves.toEqual([`${FCM}-outsider-${stamp}`]);
    // And a person reaches their own browsers, with no company in play.
    await expect(
      db.asPerson(outsider.id, (manager) => manager.query(`SELECT endpoint FROM public.push_endpoints_of($1)`, [outsider.id])),
    ).resolves.toEqual([{ endpoint: `${FCM}-outsider-${stamp}` }]);
  });

  it('refuses both functions with no one claimed', async () => {
    const someone = await user();
    await expect(db.app.query(`SELECT * FROM public.push_endpoints_of($1)`, [someone.id])).rejects.toMatchObject({ code: '42501' });
    await expect(db.app.query(`SELECT public.push_subscription_claim($1, 'x', 'y')`, [`${FCM}-nobody`])).rejects.toMatchObject({ code: '42501' });
    // A company's job is no person: it registers no browser.
    await expect(
      db.asTenant(company, (manager) => manager.query(`SELECT public.push_subscription_claim($1, 'x', 'y')`, [`${FCM}-job`])),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("grants the claim's owner no one's keys", async () => {
    const [privileges] = await admin.query(
      `SELECT has_column_privilege('virtex_push_claims', 'push_subscription', 'p256dh', 'SELECT') AS p256dh,
              has_column_privilege('virtex_push_claims', 'push_subscription', 'auth', 'SELECT') AS auth,
              has_table_privilege('virtex_push_claims', 'push_subscription', 'UPDATE') AS updates,
              has_table_privilege('virtex_push_delivery', 'push_subscription', 'DELETE') AS delivery_deletes,
              (SELECT bool_or(rolcanlogin OR rolbypassrls) FROM pg_roles WHERE rolname IN ('virtex_push_claims', 'virtex_push_delivery')) AS escapes`,
    );
    expect(privileges).toEqual({ p256dh: false, auth: false, updates: false, delivery_deletes: false, escapes: false });
  });

  it('the database refuses a second row for the same endpoint', async () => {
    const carol = await user();
    const endpoint = `${FCM}-unique-${Date.now()}`;
    await subscribe(carol, endpoint);
    await expect(
      admin.query(`INSERT INTO push_subscription (endpoint, p256dh, auth, "userId") VALUES ($1, 'x', 'y', $2)`, [endpoint, carol.id]),
    ).rejects.toMatchObject({ code: '23505' });
  });
});
