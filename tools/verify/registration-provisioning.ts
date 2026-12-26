/**
 * Executable proof that a paid signup produces a tenant that can keep books.
 *
 * ## What this exists to stop from happening again
 *
 * `ProfileRegistrationStrategy.provision()` — the call that gives a new tenant its country's
 * chart of accounts and taxes — had exactly one caller in the entire repository: its own unit
 * test. Registration was supposed to reach it through the `user.registered` event, and that
 * event's single listener had an empty body labelled "Placeholder implementation to satisfy build
 * requirements".
 *
 * So every customer who ever paid received an organization with zero accounts and zero taxes:
 * no journal entry, no invoice, no period close. The whole test suite was green, because no test
 * ever drove the registration path end to end.
 *
 * This drives `TenantOnboardingService.completePendingRegistration` — the exact method the Stripe
 * webhook and `POST /auth/register-confirm` both call — and then asks the database what the
 * tenant actually got. It runs in CI.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { AppModule } from '../../apps/backend/api/src/app/app.module';
import { TenantOnboardingService } from '../../apps/backend/api/src/app/control-plane/onboarding/tenant-onboarding.service';
import { LocalizationService } from '../../apps/backend/api/src/app/localization/services/localization.service';
import { SaasService } from '../../apps/backend/api/src/app/saas/saas.service';
import { User } from '../../apps/backend/api/src/app/users/entities/user.entity/user.entity';
import { taxSchemeFor } from '../../apps/backend/api/src/app/markets';
import { purgeProbeAccounts } from './probe-cleanup';
import { SYSTEM_JOURNALS } from '../../apps/backend/api/src/app/contracts/ledger-posting/system-journals';
import { openProbeSignup } from './support/probe-signup';

/** A tax id that passes each country's real check-digit algorithm. */
const FISCAL_IDENTITIES: ReadonlyArray<{ country: string; taxId: string; kind: string; state: string }> = [
  // Each with a division its market publishes: the probe used to write `'32'` everywhere but the
  // United States, a value no door accepts for Brazil, Chile or Mexico (L-7).
  { country: 'DO', taxId: '131190316', kind: 'company', state: '32' },
  { country: 'US', taxId: '12-3456789', kind: 'company', state: 'TX' },
  { country: 'MX', taxId: 'DEM010203AB5', kind: 'company', state: 'CMX' },
  { country: 'CL', taxId: '76086428-5', kind: 'company', state: 'RM' },
  { country: 'BR', taxId: '11222333000181', kind: 'company', state: 'SP' },
];

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

async function main() {
  const app = await NestFactory.create(AppModule, new FastifyAdapter(), {
    logger: ['error', 'warn'],
  });
  await app.init();

  const ds = app.get(DataSource);
  const registration = app.get(TenantOnboardingService);
  const localization = app.get(LocalizationService);

  // These identities are fixed and well-formed, and `organizations` is uniquely indexed on
  // (tax_id, fiscal_region_id): without this the script passes once and fails on every run after.
  const purged = await purgeProbeAccounts(ds);
  if (purged > 0) console.log(`  · released ${purged} fiscal identity(ies) held by a previous run\n`);

  const saas = app.get(SaasService);

  const plans = await saas.getPlans();
  const plan = plans[0];
  if (!plan) {
    console.error('No plans seeded; SaasService.seedPlans did not run.');
    process.exit(1);
  }

  // The provider's references are unique per run: a provider subscription bills one subscription
  // of ours, so a second run reusing the first one's would be refused, correctly.
  const probeRun = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  for (const identity of FISCAL_IDENTITIES) {
    const region = await localization.findRegionByCountryCode(identity.country);
    if (!region) {
      check(`${identity.country}: fiscal region seeded`, false);
      continue;
    }

    const email = `provisioning-probe-${identity.country.toLowerCase()}-${Date.now()}@example.test`;
    const pending = await openProbeSignup(app, {
        email,
        firstName: 'Provisioning',
        lastName: 'Probe',
        phone: null,
        phoneVerified: false,
        // A real Argon2id hash; this path never verifies it, but the column is NOT NULL.
        passwordHash:
        '$argon2id$v=19$m=65536,t=3,p=4$nQX58JdpAHj04FlImXHVGg$KqRBXlHTOlTtTorAd6friuDAvPPmpa+0E7cDUf/5p9I',
        organizationName: `Probe ${identity.country}`,
        taxId: identity.taxId,
        taxpayerKind: identity.kind,
        fiscalProfile: {},
        fiscalRegionId: region.id,
        industry: 'technology',
        companySize: '1-10',
        address: 'Calle Probe 1',
        city: 'Ciudad Probe',
        state: identity.state,
        postalCode: '10101',
        countryCode: identity.country,
        planSlug: plan.slug,
    });

    let user: User;
    try {
      user = await registration.completePendingRegistration(pending.id, {
        customerId: `cus_probe_${identity.country}_${probeRun}`,
        subscriptionId: `sub_probe_${identity.country}_${probeRun}`,
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3_600_000),
      });
    } catch (e) {
      check(`${identity.country}: signup materialises`, false, (e as Error).message);
      continue;
    }

    const orgId = (user as unknown as { organizationId: string }).organizationId;
    const countOf = async (table: string): Promise<number> =>
      Number(
        (
          await ds.query(
            `SELECT COUNT(*)::int AS n FROM ${table} WHERE organization_id = $1`,
            [orgId],
          )
        )[0].n,
      );

    const accounts = await countOf('accounts');
    const taxes = await countOf('taxes');
    const roles = await countOf('roles');
    const memberships = await countOf('user_organizations');
    const org = (
      await ds.query(
        `SELECT plan_id, subscription_status, tax_id, tax_id_verified_at FROM organizations WHERE id = $1`,
        [orgId],
      )
    )[0];

    // The whole point: an ERP tenant with no ledger is not a tenant.
    check(`${identity.country}: chart of accounts provisioned`, accounts >= 25, `${accounts} accounts`);
    check(`${identity.country}: roles created`, roles >= 3, `${roles} roles`);
    check(`${identity.country}: owner membership written`, memberships === 1, `${memberships} rows`);
    check(`${identity.country}: plan assigned`, Boolean(org?.plan_id));
    check(
      `${identity.country}: subscription recorded`,
      org?.subscription_status === 'active',
      String(org?.subscription_status),
    );
    check(`${identity.country}: fiscal identity verified`, Boolean(org?.tax_id_verified_at));

    // Every journal the product posts to, from the one catalogue the services name them through.
    // Five times a service looked up a journal no signup created — BANCOS, DEPREC, CIERRE, CONCIL,
    // ACT-FIJOS — and the operation failed on every company (FINB-10).
    const journalCodes = new Set(
      (await ds.query(`SELECT code FROM journals WHERE organization_id = $1`, [orgId])).map((row: { code: string }) => row.code),
    );
    const missingJournals = Object.values(SYSTEM_JOURNALS)
      .map((journal) => journal.code)
      .filter((code) => !journalCodes.has(code));
    check(`${identity.country}: every system journal provisioned`, missingJournals.length === 0, missingJournals.join(', ') || 'none missing');

    // The plan the signup paid for is in the plan history, written by the one door that changes it.
    const history: Array<{ reason: string; new_plan_id: string; changed_by: string | null }> = await ds.query(
      `SELECT reason, new_plan_id, changed_by FROM organization_subscription_history WHERE organization_id = $1`,
      [orgId],
    );
    check(
      `${identity.country}: plan history records the signup`,
      history.length === 1 && history[0].reason === 'registration' && history[0].new_plan_id === org?.plan_id && history[0].changed_by === user.id,
      JSON.stringify(history),
    );

    // Brazil and the United States have no single national consumption tax to seed, and their
    // schemes say so; everywhere else a signup without taxes cannot issue a compliant document.
    const expectsTaxes = !taxSchemeFor(identity.country)?.configurationRequired;
    if (expectsTaxes) {
      check(`${identity.country}: taxes provisioned`, taxes >= 1, `${taxes} taxes`);
    } else {
      check(`${identity.country}: taxes deferred by design`, taxes === 0, `${taxes} taxes`);
    }

    // The working defaults (database/seeds/tenant-defaults.ts): a company can sell, file a
    // product and — in the Dominican Republic — run payroll without building these first.
    const finalConsumers = Number(
      (
        await ds.query(
          `SELECT COUNT(*)::int AS n FROM customers WHERE organization_id = $1 AND is_final_consumer`,
          [orgId],
        )
      )[0].n,
    );
    check(`${identity.country}: final consumer seeded`, finalConsumers === 1, `${finalConsumers} rows`);
    check(`${identity.country}: default product category`, (await countOf('product_categories')) >= 1);
    // In the signup's own transaction (ARQ-11): a listener of the company's creation used to seed
    // them on another connection before the signup committed, and found no company to seed.
    const terms: Array<{ code: string; isDefault: boolean }> = await ds.query(
      `SELECT code, is_default AS "isDefault" FROM payment_terms WHERE organization_id = $1 AND is_active ORDER BY code`,
      [orgId],
    );
    check(
      `${identity.country}: standard payment terms, due on receipt by default`,
      terms.map((term) => term.code).join(',') === 'NET00,NET15,NET30,NET60' &&
        terms.filter((term) => term.isDefault).map((term) => term.code).join(',') === 'NET00',
      JSON.stringify(terms),
    );
    const tills = Number(
      (
        await ds.query(
          `SELECT COUNT(*)::int AS n FROM bank_accounts WHERE organization_id = $1 AND account_type = 'CASH'`,
          [orgId],
        )
      )[0].n,
    );
    check(`${identity.country}: cash account on the chart's cash account`, tills === 1, `${tills} accounts`);
    if (identity.country === 'DO') {
      const concepts = await countOf('payroll_concepts');
      check(`${identity.country}: payroll concepts seeded`, concepts >= 10, `${concepts} concepts`);
    }

    // Idempotency: the Stripe webhook and the browser redirect race each other, and both call
    // this. A second call must return the same account, not a second one.
    const again = await registration.completePendingRegistration(pending.id, {
      customerId: `cus_probe_${identity.country}_${probeRun}`,
      subscriptionId: `sub_probe_${identity.country}_${probeRun}`,
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3_600_000),
    });
    check(`${identity.country}: completion is idempotent`, again.id === user.id);
    check(
      `${identity.country}: no duplicate chart of accounts`,
      (await countOf('accounts')) === accounts,
    );
    check(
      `${identity.country}: no duplicate final consumer`,
      Number((await ds.query(`SELECT COUNT(*)::int AS n FROM customers WHERE organization_id = $1`, [orgId]))[0].n) === 1,
    );
  }

  // The race itself (F-16): the webhook and the browser complete the same signup AT ONCE, not one
  // after the other. Both must return the same person, and the signup must produce one company.
  // Before the registration was claimed with a lock, the loser failed on the fiscal identity, and
  // its failure cancelled and refunded the subscription the winner had just bound.
  await purgeProbeAccounts(ds);
  {
    const [identity] = FISCAL_IDENTITIES;
    const region = await localization.findRegionByCountryCode(identity.country);
    const pending = await openProbeSignup(app, {
      email: `provisioning-probe-race-${Date.now()}@example.test`,
      firstName: 'Provisioning',
      lastName: 'Race',
      passwordHash:
        '$argon2id$v=19$m=65536,t=3,p=4$nQX58JdpAHj04FlImXHVGg$KqRBXlHTOlTtTorAd6friuDAvPPmpa+0E7cDUf/5p9I',
      organizationName: `Probe race ${identity.country}`,
      taxId: identity.taxId,
      taxpayerKind: identity.kind,
      fiscalProfile: {},
      fiscalRegionId: region?.id ?? null,
      address: 'Calle Probe 1',
      city: 'Ciudad Probe',
      state: '32',
      postalCode: '10101',
      countryCode: identity.country,
      planSlug: plan.slug,
    });
    const paid = {
      customerId: `cus_probe_race_${probeRun}`,
      subscriptionId: `sub_probe_race_${probeRun}`,
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3_600_000),
    };
    const [webhook, confirm] = await Promise.allSettled([
      registration.completePendingRegistration(pending.id, paid),
      registration.completePendingRegistration(pending.id, paid),
    ]);
    const outcome = (settled: PromiseSettledResult<User>) =>
      settled.status === 'fulfilled' ? `person ${settled.value.id}` : `refused: ${(settled.reason as Error).message}`;
    check(
      'concurrent completions of one signup both return its person',
      webhook.status === 'fulfilled' && confirm.status === 'fulfilled' && webhook.value.id === confirm.value.id,
      `webhook ${outcome(webhook)}; confirm ${outcome(confirm)}`,
    );
    // Counted across every company: this verifier runs as the schema's owner (ci.yml).
    const [{ n: companies }] = await ds.query(
      `SELECT count(*)::int AS n FROM organizations WHERE tax_id = $1 AND fiscal_region_id = $2`,
      [identity.taxId, region?.id],
    );
    check('concurrent completions of one signup produce one company', companies === 1, `${companies} companies`);
  }

  console.log(
    failures.length
      ? `\nFAILURES:\n${failures.map((f) => `  - ${f}`).join('\n')}`
      : '\nEVERY SIGNUP PRODUCES A TENANT THAT CAN KEEP BOOKS',
  );
  await app.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
