import { DataSource } from 'typeorm';
import { promises as dns } from 'dns';
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CryptoUtil } from '../../shared/utils/crypto.util';
import { OrganizationDomain } from '../../organizations/entities/organization-domain.entity';
import { IdentityProvider } from '../entities/identity-provider.entity';
import { SsoAdminService, PENDING_DOMAIN_CLAIM_TTL_MS } from './sso-admin.service';
import {
  DOMAIN_REVERIFY_FAILURE_THRESHOLD,
  SsoDomainReverificationService,
} from './sso-domain-reverification.service';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * SSO domain claims, against Postgres: the uniqueness that matters is enforced by a partial index,
 * and a race between two organizations is settled by it, which a mock cannot show.
 *
 *  - An unproven claim blocks nobody and tells nobody anything.
 *  - A pending claim expires.
 *  - The first organization to prove DNS control wins; the second is told.
 *  - A verified claim whose record disappears lapses after a few days, and SSO goes with it.
 */
describeWithDb('SSO domain claims', () => {
  jest.setTimeout(120_000);

  // AUDIT-005: `ds` is the application role (RLS on), `owner` writes the fixtures.

  let db: AppRoleHarness;

  let ds: DataSource;

  let owner: DataSource;
  let admin: SsoAdminService;
  let reverify: SsoDomainReverificationService;
  let orgA: { id: string };
  let orgB: { id: string };
  /** Every company the suite created: none was ever deleted (F-31). */
  const created: string[] = [];
  const txt = jest.spyOn(dns, 'resolveTxt');

  const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const aDomain = () => `claims-${unique()}.example`;

  /** Publish exactly these TXT values for any host. */
  const publish = (...values: string[]) => txt.mockResolvedValue(values.map((v) => [v]) as never);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds, admin: owner } = db);
    orgA = { id: await createTestOrganization(db.admin, 'DOM A') };
    orgB = { id: await createTestOrganization(db.admin, 'DOM B') };
    created.push(orgA.id, orgB.id);

    const uow = new TenantUnitOfWork(ds);
    admin = new SsoAdminService(
      uow.getRepository(IdentityProvider),
      uow.getRepository(OrganizationDomain),
      {} as never,
      { get: () => undefined } as never,
      {} as never,
    );
    reverify = new SsoDomainReverificationService(
      uow,
      uow.getRepository(OrganizationDomain),
      uow.getRepository(IdentityProvider),
      { runOnce: jest.fn() } as never,
    );
  });

  afterAll(async () => {
    txt.mockRestore();
    await deleteTestOrganizations(db?.admin, ...created);
    await db?.close();
  });

  const claimOf = (id: string) => owner.getRepository(OrganizationDomain).findOneByOrFail({ id });

  it('lets two organizations hold a pending claim on the same domain, saying nothing about the other', async () => {
    const domain = aDomain();
    const a = await db.asTenant(orgA.id, () => admin.addDomain(orgA.id, domain));
    const b = await db.asTenant(orgB.id, () => admin.addDomain(orgB.id, domain));

    expect(a.verified).toBe(false);
    expect(b.verified).toBe(false);
    expect(a.dnsRecord.value).not.toBe(b.dnsRecord.value);
  });

  it('is idempotent for the same organization', async () => {
    const domain = aDomain();
    const first = await db.asTenant(orgA.id, () => admin.addDomain(orgA.id, domain));
    const again = await db.asTenant(orgA.id, () => admin.addDomain(orgA.id, domain.toUpperCase() + '.'));
    expect(again.id).toBe(first.id);
  });

  it('verifies the organization that proves DNS control, and refuses the next one', async () => {
    const domain = aDomain();
    const a = await db.asTenant(orgA.id, () => admin.addDomain(orgA.id, domain));
    const b = await db.asTenant(orgB.id, () => admin.addDomain(orgB.id, domain));

    publish(a.dnsRecord.value, b.dnsRecord.value);
    await expect(db.asTenant(orgA.id, () => admin.verifyDomain(orgA.id, a.id))).resolves.toEqual({ verified: true });
    await expect(db.asTenant(orgB.id, () => admin.verifyDomain(orgB.id, b.id))).rejects.toBeInstanceOf(ConflictException);
    expect((await claimOf(b.id)).verified).toBe(false);
  });

  it('refuses a record that does not carry the organization\'s own token', async () => {
    const domain = aDomain();
    const a = await db.asTenant(orgA.id, () => admin.addDomain(orgA.id, domain));
    publish('virtex-sso-verification=someone-else');
    await expect(db.asTenant(orgA.id, () => admin.verifyDomain(orgA.id, a.id))).rejects.toThrow();
  });

  it('discards a pending claim that outlived its window', async () => {
    const domain = aDomain();
    const a = await db.asTenant(orgA.id, () => admin.addDomain(orgA.id, domain));
    await owner.query(
      `UPDATE organization_domains SET created_at = now() - ($2 || ' milliseconds')::interval WHERE id = $1`,
      [a.id, String(PENDING_DOMAIN_CLAIM_TTL_MS + 60_000)],
    );

    const listed = await db.asTenant(orgA.id, () => admin.listDomains(orgA.id));
    expect(listed.find((d) => d.id === a.id)).toBeUndefined();
  });

  describe('daily re-verification', () => {
    async function verifiedClaimWithIdp() {
      const domain = aDomain();
      const org = { id: await createTestOrganization(db.admin, 'DOM R') };
      created.push(org.id);
      const claim = await db.asTenant(org.id, () => admin.addDomain(org.id, domain));
      publish(claim.dnsRecord.value);
      await db.asTenant(org.id, () => admin.verifyDomain(org.id, claim.id));
      const idp = await owner.getRepository(IdentityProvider).save({
        organizationId: org.id,
        name: 'Okta',
        issuerUrl: 'https://idp.example',
        clientId: 'c',
        // Sealed by the cipher itself: the column admits nothing else (its CHECK).
        clientSecretEncrypted: new CryptoUtil(new ConfigService()).encrypt('client-secret'),
        enabled: true,
      } as unknown as IdentityProvider);
      return { org, claimId: claim.id, idpId: idp.id };
    }

    it('keeps a claim whose record is still there', async () => {
      const { claimId } = await verifiedClaimWithIdp();
      const claim = await claimOf(claimId);
      publish(claim.verificationToken);

      await expect(reverify.recheck(claim)).resolves.toBe('present');
      expect(await claimOf(claimId)).toMatchObject({ verified: true, failedChecks: 0 });
    });

    it('does not count a DNS outage against anybody', async () => {
      const { claimId } = await verifiedClaimWithIdp();
      txt.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }));

      await expect(reverify.recheck(await claimOf(claimId))).resolves.toBe('unknown');
      expect(await claimOf(claimId)).toMatchObject({ verified: true, failedChecks: 0 });
    });

    it('lapses after consecutive absences and disables SSO for an organization left with no domain', async () => {
      const { claimId, idpId } = await verifiedClaimWithIdp();
      txt.mockRejectedValue(Object.assign(new Error('gone'), { code: 'ENOTFOUND' }));

      for (let i = 1; i < DOMAIN_REVERIFY_FAILURE_THRESHOLD; i++) {
        await reverify.recheck(await claimOf(claimId));
        expect(await claimOf(claimId)).toMatchObject({ verified: true, failedChecks: i });
      }
      await reverify.recheck(await claimOf(claimId));

      expect(await claimOf(claimId)).toMatchObject({ verified: false, verifiedAt: null });
      const idp = await owner.getRepository(IdentityProvider).findOneByOrFail({ id: idpId });
      expect(idp.enabled).toBe(false);
    });
  });
});
