import { QueryRunner } from 'typeorm';
import { Organization } from '../organizations/entities/organization.entity';
import { Customer } from '../customers/entities/customer.entity';
import { PaymentTerm, PaymentTermInstallmentRow } from './entities/payment-term.entity';
import {
  AppRoleHarness,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * The previous version's days and sentences and this version's payment terms are one set of terms
 * (1790140400000-PaymentTerms, `previousVersionKeepsTerms`).
 *
 * That version computes every due date from `payment_term_days` on the customer and the supplier and
 * `default_payment_term_days` on the company, and writes them with a sentence; this one reads and
 * writes the term. Going back to the previous image is how a bad release is undone, and a rolling
 * deploy runs both at once: whichever writes, both must give the same date. The previous version's
 * writes are written here as it sends them — plain SQL on its columns — as the application's role,
 * under row security; this version's through its entities.
 */
describeWithDb('payment terms beside the previous version', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  const organizations: string[] = [];

  /** A company as the previous version creates one: its settings row, and no payment term. */
  const newOrganization = async (defaultDays = 0): Promise<string> => {
    const repo = db.admin.getRepository(Organization);
    const org = await repo.save(
      repo.create({
        legalName: `Previous terms ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      } as Partial<Organization>),
    );
    organizations.push(org.id);
    await db.asTenant(org.id, (m) =>
      m.query(`INSERT INTO "organization_settings" ("organization_id", "base_currency", "default_payment_term_days") VALUES ($1, 'DOP', $2)`, [
        org.id,
        defaultDays,
      ]),
    );
    return org.id;
  };

  const previousCustomer = (org: string, name: string, days: number | null, sentence: string | null = null) =>
    db.asTenant(org, async (m) => {
      const [row] = await m.query<{ id: string }[]>(
        `INSERT INTO "customers" ("organization_id", "companyName", "payment_term_days", "paymentTerms") VALUES ($1, $2, $3, $4) RETURNING "id"`,
        [org, name, days, sentence],
      );
      return row.id;
    });

  const party = (org: string, id: string) =>
    db.asTenant(org, async (m) => {
      const [row] = await m.query<{ code: string | null; days: number | null; sentence: string | null }[]>(
        `SELECT p."code", c."payment_term_days" AS "days", c."paymentTerms" AS "sentence"
           FROM "customers" c LEFT JOIN "payment_terms" p ON p."id" = c."payment_term_id" WHERE c."id" = $1`,
        [id],
      );
      return row;
    });

  const reports = (org: string, id: string) =>
    db.asTenant(org, (m) =>
      m.query<{ text: string; days: number | null; reason: string }[]>(
        `SELECT "original_text" AS "text", "original_days" AS "days", "reason"
           FROM "payment_term_migration_exceptions" WHERE "party_id" = $1 AND "resolved_at" IS NULL`,
        [id],
      ),
    );

  const companyDefault = (org: string) =>
    db.asTenant(org, async (m) => {
      const [row] = await m.query<{ code: string; days: number }[]>(
        `SELECT p."code", s."default_payment_term_days" AS "days"
           FROM "organization_settings" s LEFT JOIN "payment_terms" p ON p."organization_id" = s."organization_id" AND p."is_default"
          WHERE s."organization_id" = $1`,
        [org],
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

  it('gives a company the previous version creates the standard terms, its default from its days', async () => {
    const org = await newOrganization(15);
    const terms = await db.asTenant(org, (m) =>
      m.query<{ code: string; name: string; isDefault: boolean }[]>(
        `SELECT "code", "name", "is_default" AS "isDefault" FROM "payment_terms" ORDER BY "code"`,
      ),
    );
    expect(terms).toEqual([
      { code: 'NET00', name: 'Contado', isDefault: false },
      { code: 'NET15', name: 'Neto 15 días', isDefault: true },
      { code: 'NET30', name: 'Neto 30 días', isDefault: false },
      { code: 'NET60', name: 'Neto 60 días', isDefault: false },
    ]);
  });

  it("still gives them when the previous version's signup has already put a customer on a term", async () => {
    // Its signup writes «Consumidor final» at 0 days in the company's own transaction: the cash term
    // exists before the commit, and the company must still get the others and its default.
    const repo = db.admin.getRepository(Organization);
    const org = (await repo.save(repo.create({ legalName: `Signup ${Date.now()}`, timezone: 'America/Santo_Domingo' } as Partial<Organization>))).id;
    organizations.push(org);
    await db.asTenant(org, (manager) =>
      manager.transaction(async (m) => {
        await m.query(`INSERT INTO "organization_settings" ("organization_id", "base_currency") VALUES ($1, 'DOP')`, [org]);
        await m.query(`INSERT INTO "customers" ("organization_id", "companyName", "payment_term_days") VALUES ($1, 'Consumidor final', 0)`, [org]);
      }),
    );
    const terms = await db.asTenant(org, (m) =>
      m.query<{ code: string; isDefault: boolean }[]>(`SELECT "code", "is_default" AS "isDefault" FROM "payment_terms" ORDER BY "code"`),
    );
    expect(terms).toEqual([
      { code: 'NET00', isDefault: true },
      { code: 'NET15', isDefault: false },
      { code: 'NET30', isDefault: false },
      { code: 'NET60', isDefault: false },
    ]);
  });

  it('leaves alone a company whose transaction gave it its own terms', async () => {
    const repo = db.admin.getRepository(Organization);
    const org = (await repo.save(repo.create({ legalName: `Own terms ${Date.now()}`, timezone: 'America/Santo_Domingo' } as Partial<Organization>))).id;
    organizations.push(org);
    // One transaction, as the provisioning writes a company's settings and its terms.
    await db.asTenant(org, (manager) => manager.transaction(async (m) => {
      await m.query(`INSERT INTO "organization_settings" ("organization_id", "base_currency") VALUES ($1, 'DOP')`, [org]);
      await m.save(
        m.create(PaymentTerm, {
          organizationId: org,
          code: 'OWN',
          name: 'Propio',
          isDefault: true,
          isActive: true,
          installments: [Object.assign(new PaymentTermInstallmentRow(), { organizationId: org, sequence: 1, percentage: 100, dueDays: 20 })],
        }),
      );
    }));
    expect(await db.asTenant(org, (m) => m.query(`SELECT "code" FROM "payment_terms"`))).toEqual([{ code: 'OWN' }]);
    expect(await companyDefault(org)).toEqual({ code: 'OWN', days: 20 });
  });

  it("puts the previous version's customers on the term for their days, and reports the sentences their days do not explain", async () => {
    const org = await newOrganization();
    const thirty = await previousCustomer(org, 'Treinta', 30, 'Neto 30');
    const odd = await previousCustomer(org, 'Cuarenta y cinco', 45);
    const fromText = await previousCustomer(org, 'Solo frase', null, '20 días');
    const vague = await previousCustomer(org, 'A convenir', null, 'a convenir');

    expect(await party(org, thirty)).toEqual({ code: 'NET30', days: 30, sentence: 'Neto 30' });
    expect(await party(org, odd)).toEqual({ code: 'NET45', days: 45, sentence: null });
    // The sentence states the days: the customer gets them, on both sides, and a person is told.
    expect(await party(org, fromText)).toEqual({ code: 'NET20', days: 20, sentence: '20 días' });
    expect(await party(org, vague)).toEqual({ code: null, days: null, sentence: 'a convenir' });
    expect(await reports(org, thirty)).toEqual([]);
    expect(await reports(org, fromText)).toEqual([{ text: '20 días', days: null, reason: 'DAYS_FROM_TEXT' }]);
    expect(await reports(org, vague)).toEqual([{ text: 'a convenir', days: null, reason: 'TEXT_NOT_UNDERSTOOD' }]);

    // A later sentence updates the open report; it does not add one.
    await db.asTenant(org, (m) => m.query(`UPDATE "customers" SET "paymentTerms" = 'cuando pueda' WHERE "id" = $1`, [vague]));
    expect(await reports(org, vague)).toEqual([{ text: 'cuando pueda', days: null, reason: 'TEXT_NOT_UNDERSTOOD' }]);
  });

  it("gives the previous version the days and the name of the term this version picks, and the term's later changes", async () => {
    const org = await newOrganization();
    const customer = await previousCustomer(org, 'Cliente', 30, 'Neto 30');
    const sixty = await db.asTenant(org, (m) => m.findOneByOrFail(PaymentTerm, { organizationId: org, code: 'NET60' }));

    await db.asTenant(org, async (m) => {
      const row = await m.findOneByOrFail(Customer, { id: customer });
      await m.save(Object.assign(row, { paymentTermId: sixty.id }));
    });
    expect(await party(org, customer)).toEqual({ code: 'NET60', days: 60, sentence: 'Neto 60 días' });

    // Split and renamed in one transaction: the date by which everything is due, the new name where
    // it was the name.
    await db.asTenant(org, (manager) => manager.transaction(async (m) => {
      await m.query(`UPDATE "payment_term_installments" SET "percentage" = 40 WHERE "payment_term_id" = $1`, [sixty.id]);
      await m.query(
        `INSERT INTO "payment_term_installments" ("organization_id", "payment_term_id", "sequence", "percentage", "due_days") VALUES ($1, $2, 2, 60, 90)`,
        [org, sixty.id],
      );
      await m.query(`UPDATE "payment_terms" SET "name" = '40 % a 60, resto a 90' WHERE "id" = $1`, [sixty.id]);
    }));
    expect(await party(org, customer)).toEqual({ code: 'NET60', days: 90, sentence: '40 % a 60, resto a 90' });
    // The previous version writing what the term already says changes nothing.
    await db.asTenant(org, (m) => m.query(`UPDATE "customers" SET "payment_term_days" = 90 WHERE "id" = $1`, [customer]));
    expect(await party(org, customer)).toMatchObject({ code: 'NET60', days: 90 });
    expect(await reports(org, customer)).toEqual([]);
  });

  it("moves the company's default either way, the term's version with it", async () => {
    const org = await newOrganization();
    expect(await companyDefault(org)).toEqual({ code: 'NET00', days: 0 });

    const before = await db.asTenant(org, (m) => m.findOneByOrFail(PaymentTerm, { organizationId: org, code: 'NET30' }));
    await db.asTenant(org, (m) => m.query(`UPDATE "organization_settings" SET "default_payment_term_days" = 30 WHERE "organization_id" = $1`, [org]));
    expect(await companyDefault(org)).toEqual({ code: 'NET30', days: 30 });
    const after = await db.asTenant(org, (m) => m.findOneByOrFail(PaymentTerm, { organizationId: org, code: 'NET30' }));
    expect(after.version).toBe(before.version + 1);

    await db.asTenant(org, (m) => m.query(`UPDATE "organization_settings" SET "default_payment_term_days" = 75 WHERE "organization_id" = $1`, [org]));
    expect(await companyDefault(org)).toEqual({ code: 'NET75', days: 75 });

    // This version moves it as its service does: the old default first, then the new one.
    await db.asTenant(org, (manager) => manager.transaction(async (m) => {
      await m.query(`UPDATE "payment_terms" SET "is_default" = false WHERE "organization_id" = $1 AND "is_default"`, [org]);
      await m.query(`UPDATE "payment_terms" SET "is_default" = true WHERE "organization_id" = $1 AND "code" = 'NET15'`, [org]);
    }));
    expect(await companyDefault(org)).toEqual({ code: 'NET15', days: 15 });
  });

  it('makes one term when two writers of the previous version need it at once', async () => {
    const org = await newOrganization();
    const open = async (): Promise<QueryRunner> => {
      const runner = db.app.createQueryRunner();
      await runner.connect();
      await runner.query(`SELECT set_config('app.current_organization', $1, false)`, [org]);
      await runner.startTransaction();
      return runner;
    };
    const first = await open();
    const second = await open();
    try {
      await first.query(`INSERT INTO "customers" ("organization_id", "companyName", "payment_term_days") VALUES ($1, 'Primero', 77)`, [org]);
      const [{ pid }] = await second.query(`SELECT pg_backend_pid() AS "pid"`);
      const waiting = second.query(`INSERT INTO "customers" ("organization_id", "companyName", "payment_term_days") VALUES ($1, 'Segundo', 77)`, [org]);
      // The second waits on the first's term code; observed, not assumed by a timer.
      for (let i = 0; i < 200; i++) {
        const [row] = await db.admin.query(`SELECT "wait_event_type" AS "wait" FROM pg_stat_activity WHERE "pid" = $1`, [pid]);
        if (row?.wait === 'Lock') break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const [{ wait }] = await db.admin.query(`SELECT "wait_event_type" AS "wait" FROM pg_stat_activity WHERE "pid" = $1`, [pid]);
      expect(wait).toBe('Lock');
      await first.commitTransaction();
      await waiting;
      await second.commitTransaction();
    } finally {
      if (first.isTransactionActive) await first.rollbackTransaction();
      if (second.isTransactionActive) await second.rollbackTransaction();
      await first.release();
      await second.release();
    }
    const rows = await db.asTenant(org, (m) =>
      m.query(`SELECT p."code", count(c."id")::int AS "parties" FROM "payment_terms" p LEFT JOIN "customers" c ON c."payment_term_id" = p."id" WHERE p."code" LIKE 'NET77%' GROUP BY p."code"`),
    );
    expect(rows).toEqual([{ code: 'NET77', parties: 2 }]);
  });

  it("never reaches another company's terms", async () => {
    const org = await newOrganization();
    const theirs = await newOrganization();
    const term = await db.asTenant(theirs, (m) => m.findOneByOrFail(PaymentTerm, { organizationId: theirs, code: 'NET30' }));
    await expect(
      db.asTenant(org, (m) =>
        m.query(`INSERT INTO "customers" ("organization_id", "companyName", "payment_term_id") VALUES ($1, 'Ajeno', $2)`, [org, term.id]),
      ),
    ).rejects.toThrow();
    await expect(
      db.asTenant(org, (m) => m.query(`UPDATE "organization_settings" SET "default_payment_term_days" = 30 WHERE "organization_id" = $1`, [theirs])),
    ).resolves.toBeDefined();
    expect(await companyDefault(theirs)).toEqual({ code: 'NET00', days: 0 });
  });
});
