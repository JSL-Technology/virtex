import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { PaymentTermsOnlyOnTheTerms1790202700000 } from '../database/migrations/1790202700000-PaymentTermsOnlyOnTheTerms';

/**
 * A due date comes from the payment term and nothing else (PaymentTermsOnlyOnTheTerms1790202700000).
 * Up retires the days and the sentences kept for the previous version, their triggers and their
 * rules, without moving any party off its term; down puts them back, holding what the triggers kept
 * there, and kept in step again.
 *
 * Runs on a database of its own, migrated to just before this migration: the terms are written and
 * committed there with the layer in place, as the previous version wrote them, and the migration runs
 * forward, back and forward again, each step in a transaction of its own as TypeORM runs it
 * (migrationsTransactionMode 'each'), so the deferred checks run at each commit, as on a deploy.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('PaymentTermsOnlyOnTheTerms migration', () => {
  jest.setTimeout(120_000);

  const LAYER = [
    'virtex_payment_term_for_days',
    'virtex_customers_keep_payment_days',
    'virtex_suppliers_keep_payment_days',
    'virtex_payment_term_reaches_previous_version',
    'virtex_organization_default_days_to_terms',
    'virtex_organization_has_terms',
    'virtex_payment_term_days_of_text',
    'virtex_payment_term_text_reason',
    'virtex_payment_term_last_days',
    'virtex_payment_term_name',
    'virtex_payment_term_translations',
  ];
  const COLUMNS: ReadonlyArray<readonly [string, string]> = [
    ['customers', 'payment_term_days'],
    ['customers', 'paymentTerms'],
    ['suppliers', 'payment_term_days'],
    ['organization_settings', 'default_payment_term_days'],
  ];

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  let customer: string;
  let supplier: string;
  const migration = new PaymentTermsOnlyOnTheTerms1790202700000();

  const committed = async (work: () => Promise<unknown>) => {
    await q.startTransaction();
    try {
      await work();
      await q.commitTransaction();
    } catch (error) {
      await q.rollbackTransaction();
      throw error;
    }
  };
  /** Who is on which term, and the terms themselves: what no step of the migration may move. */
  const terms = async () => ({
    parties: await q.query(
      `SELECT 'customer' AS "party", p."code" FROM "customers" c LEFT JOIN "payment_terms" p ON p."id" = c."payment_term_id" WHERE c."id" = $1
       UNION ALL
       SELECT 'supplier', p."code" FROM "suppliers" s LEFT JOIN "payment_terms" p ON p."id" = s."payment_term_id" WHERE s."id" = $2`,
      [customer, supplier],
    ),
    terms: await q.query(
      `SELECT p."code", p."is_default" AS "isDefault", array_agg(i."due_days" ORDER BY i."sequence") AS "days"
         FROM "payment_terms" p JOIN "payment_term_installments" i ON i."payment_term_id" = p."id"
        WHERE p."organization_id" = $1 GROUP BY p."code", p."is_default" ORDER BY p."code"`,
      [org],
    ),
  });
  const left = async () =>
    (
      await q.query(
        `SELECT (SELECT count(*)::int FROM information_schema.columns c
                  WHERE c.table_schema = 'public' AND (c.table_name, c.column_name) IN (${COLUMNS.map(([t, c]) => `('${t}', '${c}')`).join(', ')})) AS "columns",
                (SELECT count(*)::int FROM pg_proc WHERE proname = ANY($1)) AS "functions",
                (SELECT count(*)::int FROM pg_proc WHERE proname = 'virtex_payment_term_is_whole') AS "whole"`,
        [LAYER],
      )
    )[0];

  beforeAll(async () => {
    probe = await openMigrationProbe('payment_terms_only_on_the_terms', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-terms-contraction');
    q = ds.createQueryRunner();
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  let before: Awaited<ReturnType<typeof terms>>;

  it('up keeps every party on its term, and leaves nothing of the days, the sentences or their rules', async () => {
    // Written as the previous version wrote them, before the deploy: the company with its default
    // days (its standard terms come at the commit, the default from those days), then a customer
    // and a supplier by their days.
    await committed(() =>
      q.query(`INSERT INTO "organization_settings" ("organization_id", "base_currency", "default_payment_term_days") VALUES ($1, 'DOP', 30)`, [org]),
    );
    await committed(async () => {
      [{ id: customer }] = await q.query(
        `INSERT INTO "customers" ("organization_id", "companyName", "payment_term_days") VALUES ($1, 'Cliente 45', 45) RETURNING "id"`,
        [org],
      );
      [{ id: supplier }] = await q.query(
        `INSERT INTO "suppliers" ("organization_id", "name", "payment_term_days", "currency_code") VALUES ($1, 'Proveedor 15', 15, 'DOP') RETURNING "id"`,
        [org],
      );
    });
    before = await terms();
    expect(before.parties).toEqual([
      { party: 'customer', code: 'NET45' },
      { party: 'supplier', code: 'NET15' },
    ]);
    expect(before.terms.find((term: { isDefault: boolean }) => term.isDefault)).toMatchObject({ code: 'NET30', days: [30] });
    expect(await left()).toEqual({ columns: COLUMNS.length, functions: LAYER.length, whole: 1 });

    await committed(() => migration.up(q));

    expect(await terms()).toEqual(before);
    expect(await left()).toEqual({ columns: 0, functions: 0, whole: 1 });
  });

  it('down gives the days, the sentence and the default days back from the terms, and keeps them in step again', async () => {
    await committed(() => migration.down(q));

    expect(await left()).toEqual({ columns: COLUMNS.length, functions: LAYER.length, whole: 1 });
    expect(await terms()).toEqual(before);
    expect(
      await q.query(
        `SELECT (SELECT "payment_term_days" FROM "customers" WHERE "id" = $2) AS "customerDays",
                (SELECT "paymentTerms" FROM "customers" WHERE "id" = $2) AS "sentence",
                (SELECT "payment_term_days" FROM "suppliers" WHERE "id" = $3) AS "supplierDays",
                (SELECT "default_payment_term_days" FROM "organization_settings" WHERE "organization_id" = $1) AS "companyDays"`,
        [org, customer, supplier],
      ),
    ).toEqual([{ customerDays: 45, sentence: 'Neto 45 días', supplierDays: 15, companyDays: 30 }]);

    // The previous version writing days again moves the party to the term for them, and back.
    await committed(() => q.query(`UPDATE "customers" SET "payment_term_days" = 60 WHERE "id" = $1`, [customer]));
    expect((await terms()).parties[0]).toEqual({ party: 'customer', code: 'NET60' });
    await committed(() => q.query(`UPDATE "customers" SET "payment_term_days" = 45 WHERE "id" = $1`, [customer]));
    expect(await terms()).toEqual(before);
  });

  it('up again: every party on the same term, and nothing of the layer', async () => {
    await committed(() => migration.up(q));
    expect(await terms()).toEqual(before);
    expect(await left()).toEqual({ columns: 0, functions: 0, whole: 1 });
  });
});
