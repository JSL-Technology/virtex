import { Organization } from '../../organizations/entities/organization.entity';
import { LedgerSettings } from '../../accounting/settings/ledger-settings.entity';
import { AccountDefaults } from '../../chart-of-accounts/entities/account-defaults.entity';
import { CollectionsSettings } from '../../collections/settings/collections-settings.entity';
import {
  AppRoleHarness,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * The previous version's settings columns and the domains' tables are one configuration
 * (1790140600000-DomainOwnedSettings, `previousVersionKeepsSettings`).
 *
 * That version reads and writes 53 columns of `organization_settings`; this one, the table of the
 * domain that owns each setting. Going back to the previous image is how a bad release is undone, and
 * a rolling deploy runs both at once: a setting changed on either must be the setting on both. The
 * previous version's writes are written here as it sends them — plain UPDATEs and INSERTs of
 * `organization_settings` — and this version's through its entities, as its settings stores do.
 */
describeWithDb('settings beside the previous version', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  const organizations: string[] = [];

  const newOrganization = async (withSettings = true): Promise<string> => {
    const repo = db.admin.getRepository(Organization);
    const org = await repo.save(
      repo.create({
        legalName: `Previous settings ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      } as Partial<Organization>),
    );
    organizations.push(org.id);
    if (withSettings) {
      await db.asTenant(org.id, (m) =>
        m.query(`INSERT INTO "organization_settings" ("organization_id", "base_currency") VALUES ($1, 'DOP')`, [org.id]),
      );
    }
    return org.id;
  };

  const account = async (organizationId: string): Promise<string> => {
    const [row] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO "accounts" ("organization_id", "code", "name", "type", "category", "nature", "isPostable", "isActive", "version")
       VALUES ($1, $2, '{"es":"Caja"}', 'ASSET', 'CURRENT_ASSET', 'DEBIT', true, true, 1) RETURNING "id"`,
      [organizationId, `11${Math.floor(Math.random() * 1e6)}`],
    );
    return row.id;
  };

  const previousColumns = (organizationId: string, ...columns: string[]) =>
    db.asTenant(organizationId, async (m) => {
      const [row] = await m.query<Record<string, unknown>[]>(
        `SELECT ${columns.map((c) => `"${c}"`).join(', ')} FROM "organization_settings" WHERE "organization_id" = $1`,
        [organizationId],
      );
      return row;
    });

  beforeAll(async () => {
    db = await openAppRoleHarness();
  });

  afterAll(async () => {
    if (db) await deleteTestOrganizations(db.admin, ...organizations);
    await db?.close();
  });

  it('gives this version what the previous one changes', async () => {
    const org = await newOrganization();
    const cash = await account(org);

    await db.asTenant(org, (m) =>
      m.query(
        `UPDATE "organization_settings"
            SET "fx_rate_tolerance" = 0.05, "exchange_rate_type" = 'SELL', "default_cash_id" = $2,
                "collections_reminder_days" = '{1,10}', "require_mfa" = true
          WHERE "organization_id" = $1`,
        [org, cash],
      ),
    );

    const seen = await db.asTenant(org, async (m) => ({
      ledger: await m.getRepository(LedgerSettings).findOneByOrFail({ organizationId: org }),
      accounts: await m.getRepository(AccountDefaults).findOneByOrFail({ organizationId: org }),
      collections: await m.getRepository(CollectionsSettings).findOneByOrFail({ organizationId: org }),
      mfa: await m.query<{ require_mfa: boolean }[]>(`SELECT "require_mfa" FROM "security_policies"`),
    }));
    expect(seen.ledger).toMatchObject({ fxRateTolerance: 0.05, exchangeRateType: 'SELL' });
    expect(seen.accounts.defaultCashId).toBe(cash);
    expect(seen.collections.collectionsReminderDays).toEqual([1, 10]);
    expect(seen.mfa).toEqual([{ require_mfa: true }]);
  });

  it('gives the previous version what this one changes', async () => {
    const org = await newOrganization();
    const cash = await account(org);

    await db.asTenant(org, async (m) => {
      const ledger = m.getRepository(LedgerSettings);
      const row = await ledger.findOneByOrFail({ organizationId: org });
      await ledger.save(Object.assign(row, { fxRateTolerance: 0.1, fxRateMaxAgeDays: 3 }));
      const defaults = m.getRepository(AccountDefaults);
      await defaults.save(Object.assign(await defaults.findOneByOrFail({ organizationId: org }), { defaultCashId: cash }));
    });

    expect(await previousColumns(org, 'fx_rate_tolerance', 'fx_rate_max_age_days', 'default_cash_id')).toEqual({
      fx_rate_tolerance: '0.100000',
      fx_rate_max_age_days: 3,
      default_cash_id: cash,
    });
  });

  it("creates a company's domain settings from the row the previous version inserts, and never overwrites one this version wrote", async () => {
    const created = await newOrganization(false);
    await db.asTenant(created, (m) =>
      m.query(
        `INSERT INTO "organization_settings" ("organization_id", "base_currency", "budget_control_mode", "max_future_posting_days")
         VALUES ($1, 'DOP', 'warn', 10)`,
        [created],
      ),
    );
    const [budget] = await db.asTenant(created, (m) => m.query(`SELECT "budget_control_mode" FROM "budget_settings"`));
    const [ledger] = await db.asTenant(created, (m) => m.query(`SELECT "max_future_posting_days" FROM "ledger_settings"`));
    expect([budget, ledger]).toEqual([{ budget_control_mode: 'warn' }, { max_future_posting_days: 10 }]);

    // This version may have a company's ledger settings before its organization_settings row.
    const first = await newOrganization(false);
    await db.asTenant(first, (m) =>
      m.query(`INSERT INTO "ledger_settings" ("organization_id", "max_future_posting_days") VALUES ($1, 5)`, [first]),
    );
    await db.asTenant(first, (m) =>
      m.query(`INSERT INTO "organization_settings" ("organization_id", "base_currency") VALUES ($1, 'DOP')`, [first]),
    );
    const [kept] = await db.asTenant(first, (m) => m.query(`SELECT "max_future_posting_days" FROM "ledger_settings"`));
    expect(kept).toEqual({ max_future_posting_days: 5 });
  });

  it('refuses from the previous version what the domains refuse', async () => {
    const org = await newOrganization();
    const theirs = await newOrganization();
    const foreign = await account(theirs);

    // A bound its API enforced and its schema did not.
    await expect(
      db.asTenant(org, (m) => m.query(`UPDATE "organization_settings" SET "fx_rate_max_age_days" = 400 WHERE "organization_id" = $1`, [org])),
    ).rejects.toMatchObject({ driverError: { code: '23514' } });
    // Another company's account as a default: its own schema took it for all but one column.
    await expect(
      db.asTenant(org, (m) => m.query(`UPDATE "organization_settings" SET "default_bank_id" = $2 WHERE "organization_id" = $1`, [org, foreign])),
    ).rejects.toThrow();
    expect(await previousColumns(org, 'fx_rate_max_age_days', 'default_bank_id')).toEqual({ fx_rate_max_age_days: 10, default_bank_id: null });
  });

  it('leaves the domains alone when the previous version changes anything else', async () => {
    const org = await newOrganization();
    const before = await db.asTenant(org, (m) => m.query<{ updated_at: Date }[]>(`SELECT "updated_at" FROM "ledger_settings"`));
    await db.asTenant(org, (m) =>
      m.query(`UPDATE "organization_settings" SET "mail_sender_name" = 'Ventas' WHERE "organization_id" = $1`, [org]),
    );
    const after = await db.asTenant(org, (m) => m.query<{ updated_at: Date }[]>(`SELECT "updated_at" FROM "ledger_settings"`));
    expect(after).toEqual(before);
  });

  it('clears a default on both sides when its account is deleted, and a company still goes with everything', async () => {
    const org = await newOrganization();
    const excise = await account(org);
    await db.asTenant(org, (m) =>
      m.query(
        `UPDATE "organization_settings" SET "default_excise_tax_payable_id" = $2, "default_cash_id" = $2 WHERE "organization_id" = $1`,
        [org, excise],
      ),
    );
    await db.admin.query(`DELETE FROM "accounts" WHERE "id" = $1`, [excise]);
    expect(await previousColumns(org, 'default_excise_tax_payable_id', 'default_cash_id')).toEqual({
      default_excise_tax_payable_id: null,
      default_cash_id: null,
    });

    const gone = await newOrganization();
    const kept = await account(gone);
    await db.asTenant(gone, (m) =>
      m.query(`UPDATE "organization_settings" SET "default_excise_tax_payable_id" = $2 WHERE "organization_id" = $1`, [gone, kept]),
    );
    await deleteTestOrganizations(db.admin, gone);
    const [left] = await db.admin.query<{ n: string }[]>(
      `SELECT (SELECT count(*) FROM "account_defaults" WHERE "organization_id" = $1) + (SELECT count(*) FROM "organization_settings" WHERE "organization_id" = $1) AS "n"`,
      [gone],
    );
    expect(Number(left.n)).toBe(0);
  });
});
