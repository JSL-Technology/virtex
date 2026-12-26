import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { PaymentTerms1790140400000 } from './migrations/1790140400000-PaymentTerms';
import { InstallmentReadContract1790140500000 } from './migrations/1790140500000-InstallmentReadContract';

/**
 * ARQ-11: the free-text sentence and the day counts on customers, suppliers and the company become
 * references to a payment-terms master — grouped by days, every sentence the days do not explain
 * reported for a person to review, nothing guessed and nothing lost — and a supplier's currency a
 * reference to the currency catalogue.
 *
 * The suite runs on a database of its own, migrated up to just before this migration: it writes
 * the shapes the old model held and runs the migration forward, back and forward again. On the
 * shared test database the same steps held exclusive locks on `customers`, `organizations` and the
 * rest for seconds, and the suites running beside it timed out waiting.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('PaymentTerms migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let org: string;
  let q: QueryRunner;

  const migration = new PaymentTerms1790140400000();
  // The installment views read the columns this migration adds; they go first and come back last.
  const views = new InstallmentReadContract1790140500000();

  const customer = async (name: string, text: string | null, days: number | null) =>
    (
      await q.query(
        `INSERT INTO customers (organization_id, "companyName", "paymentTerms", payment_term_days) VALUES ($1, $2, $3, $4) RETURNING id`,
        [org, name, text, days],
      )
    )[0].id as string;
  const termOf = async (table: 'customers' | 'suppliers', id: string) =>
    (
      await q.query(
        `SELECT p.code FROM ${table} x LEFT JOIN payment_terms p ON p.id = x.payment_term_id WHERE x.id = $1`,
        [id],
      )
    )[0].code as string | null;

  beforeAll(async () => {
    probe = await openMigrationProbe('payment_terms', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-arq11-migration');
    // One transaction, so a refusal can be checked and rolled back to a savepoint.
    q = ds.createQueryRunner();
    await q.startTransaction();
  });

  afterAll(async () => {
    if (q?.isTransactionActive) await q.rollbackTransaction();
    await q?.release();
    await probe?.drop();
  });

  let ids: Record<string, string>;

  it('up: one term per number of days the company used, its default, each party on its days', async () => {
    await q.query(
      // The books' currency has no default (1790130300000): signup states it, and so does the fixture.
      `INSERT INTO organization_settings (organization_id, base_currency, default_payment_term_days) VALUES ($1, 'DOP', 15)
       ON CONFLICT (organization_id) DO UPDATE SET default_payment_term_days = 15`,
      [org],
    );
    ids = {
      days45: await customer('Neto con días', 'Neto 45', 45),
      textOnly: await customer('Solo texto', '30 días', null),
      cash: await customer('Al contado', 'Contado', null),
      cashZero: await customer('Contado y cero', 'Contado', 0),
      contradicts: await customer('Contradice', '50% anticipo, resto a 60', 30),
      vague: await customer('A convenir', 'a convenir', null),
      nothing: await customer('Sin nada', null, null),
      // Twelve and a hundred and twenty days: two terms, not one code for both.
      days12: await customer('Doce días', null, 12),
      days120: await customer('Ciento veinte días', null, 120),
      // A number too long for an integer: once cast whole, it stopped the migration («integer out of range»).
      longNumber: await customer('Referencia larga', 'Ref. 12345678901', null),
    };
    const role = async (name: string, permissions: string, system = false) =>
      (
        await q.query(
          `INSERT INTO roles (name, permissions, organization_id, is_system_role) VALUES ($1, $2, $3, $4) RETURNING id`,
          [name, permissions, org, system],
        )
      )[0].id as string;
    ids['treasurer'] = await role('QA treasurer', 'treasury:view,bills:view');
    ids['accountant'] = await role('ACCOUNTANT', 'journal_entries:view', true);
    ids['seller'] = await role('QA seller', 'invoices:view');
    ids['supplier'] = (
      await q.query(
        `INSERT INTO suppliers (organization_id, name, payment_term_days, currency_code) VALUES ($1, 'Proveedor 90', 90, 'usd') RETURNING id`,
        [org],
      )
    )[0].id;

    // A real run starts with nothing pending; the rows just written fire their deferred checks now.
    await q.query('SET CONSTRAINTS ALL IMMEDIATE');
    await migration.up(q);
    await views.up(q);
    await q.query('SET CONSTRAINTS ALL DEFERRED');

    const terms = await q.query(
      `SELECT p.code, p.is_default AS "isDefault", p.name, array_agg(i.percentage::float || '@' || i.due_days) AS parts
         FROM payment_terms p JOIN payment_term_installments i ON i.payment_term_id = p.id
        WHERE p.organization_id = $1 GROUP BY p.id ORDER BY p.code`,
      [org],
    );
    expect(terms.map((t: { code: string; isDefault: boolean; parts: string[] }) => [t.code, t.isDefault, t.parts])).toEqual([
      ['NET00', false, ['100@0']],
      ['NET12', false, ['100@12']],
      ['NET120', false, ['100@120']],
      ['NET15', true, ['100@15']], // the company's 15 days
      ['NET30', false, ['100@30']],
      ['NET45', false, ['100@45']],
      ['NET60', false, ['100@60']],
      ['NET90', false, ['100@90']], // the supplier's
    ]);
    // Named in the books' language (Spanish by default), the others as translations.
    expect(terms[0].name).toBe('Contado');
    expect(terms.find((t: { code: string }) => t.code === 'NET45').name).toBe('Neto 45 días');

    expect(await termOf('customers', ids['days45'])).toBe('NET45');
    expect(await termOf('customers', ids['textOnly'])).toBe('NET30'); // the sentence's only number
    expect(await termOf('customers', ids['cash'])).toBe('NET00');
    expect(await termOf('customers', ids['cashZero'])).toBe('NET00');
    expect(await termOf('customers', ids['contradicts'])).toBe('NET30'); // its days, never its sentence
    expect(await termOf('customers', ids['vague'])).toBeNull();
    expect(await termOf('customers', ids['nothing'])).toBeNull();
    expect(await termOf('customers', ids['days12'])).toBe('NET12');
    expect(await termOf('customers', ids['days120'])).toBe('NET120');
    expect(await termOf('customers', ids['longNumber'])).toBeNull();
    expect(await termOf('suppliers', ids['supplier'])).toBe('NET90');

    // The previous version computes due dates from the days: a customer given a term from its
    // sentence has the term's days, so both versions give it the same date.
    const daysOf = async (id: string) => (await q.query(`SELECT payment_term_days AS days FROM customers WHERE id = $1`, [id]))[0].days;
    expect(await daysOf(ids['textOnly'])).toBe(30);
    expect(await daysOf(ids['cash'])).toBe(0);
    expect(await daysOf(ids['vague'])).toBeNull();
  });

  it('up: whoever could open the screen still can; the accountant reads it; nobody is given manage', async () => {
    const permissionsOf = async (id: string) => (await q.query(`SELECT permissions FROM roles WHERE id = $1`, [id]))[0].permissions;
    expect(await permissionsOf(ids['treasurer'])).toBe('treasury:view,bills:view,payment_terms:view');
    expect(await permissionsOf(ids['accountant'])).toBe('journal_entries:view,payment_terms:view');
    expect(await permissionsOf(ids['seller'])).toBe('invoices:view');
  });

  it('up: reports every sentence the days do not explain, and only those', async () => {
    const exceptions = await q.query(
      `SELECT party_id AS id, original_text AS text, original_days AS days, reason
         FROM payment_term_migration_exceptions WHERE organization_id = $1 ORDER BY party_name`,
      [org],
    );
    expect(exceptions).toEqual(
      expect.arrayContaining([
        { id: ids['contradicts'], text: '50% anticipo, resto a 60', days: 30, reason: 'TEXT_CONTRADICTS_DAYS' },
        { id: ids['vague'], text: 'a convenir', days: null, reason: 'TEXT_NOT_UNDERSTOOD' },
        { id: ids['textOnly'], text: '30 días', days: null, reason: 'DAYS_FROM_TEXT' },
        { id: ids['longNumber'], text: 'Ref. 12345678901', days: null, reason: 'TEXT_CONTRADICTS_DAYS' },
      ]),
    );
    // "Neto 45" beside 45 and "Contado" beside 0 or nothing say what the days say: not reported.
    expect(exceptions).toHaveLength(4);
  });

  it("up: a supplier's currency is a reference to the catalogue, upper-cased", async () => {
    expect((await q.query(`SELECT currency_code FROM suppliers WHERE id = $1`, [ids['supplier']]))[0].currency_code).toBe('USD');
    await q.query('SAVEPOINT unknown_currency');
    await expect(
      q.query(`INSERT INTO suppliers (organization_id, name, currency_code) VALUES ($1, 'X', 'ZZZ')`, [org]),
    ).rejects.toThrow(/FK_suppliers_currency/);
    await q.query('ROLLBACK TO SAVEPOINT unknown_currency');
  });

  it('up: the database refuses a term whose installments do not total 100 %', async () => {
    await q.query('SAVEPOINT broken_term');
    const [term] = await q.query(
      `INSERT INTO payment_terms (organization_id, code, name) VALUES ($1, 'BROKEN', 'Broken') RETURNING id`,
      [org],
    );
    await q.query(
      `INSERT INTO payment_term_installments (organization_id, payment_term_id, sequence, percentage, due_days) VALUES ($1, $2, 1, 60, 30)`,
      [org, term.id],
    );
    // The check is deferred to commit; SET CONSTRAINTS runs it now, inside this transaction.
    await expect(q.query('SET CONSTRAINTS ALL IMMEDIATE')).rejects.toThrow();
    await q.query('ROLLBACK TO SAVEPOINT broken_term');
    await q.query('SET CONSTRAINTS ALL DEFERRED');
  });

  it('down: the days and the sentences as the triggers kept them — the last installment, every sentence its own', async () => {
    // A split term reaches the old model as its last installment, the date by which all is due.
    // Written in any order, checked and carried over at commit — here, at SET CONSTRAINTS.
    const [split] = await q.query(`SELECT payment_term_id AS id FROM customers WHERE id = $1`, [ids['days12']]);
    await q.query(`UPDATE payment_term_installments SET percentage = 50 WHERE payment_term_id = $1`, [split.id]);
    await q.query(
      `INSERT INTO payment_term_installments (organization_id, payment_term_id, sequence, percentage, due_days) VALUES ($1, $2, 2, 50, 40)`,
      [org, split.id],
    );
    await q.query(`SET CONSTRAINTS ALL IMMEDIATE`);
    await q.query(`SET CONSTRAINTS ALL DEFERRED`);
    await views.down(q);
    await migration.down(q);
    const rows = await q.query(
      `SELECT id, "paymentTerms" AS text, payment_term_days AS days FROM customers WHERE organization_id = $1`,
      [org],
    );
    const byId = new Map(rows.map((row: { id: string; text: string | null; days: number | null }) => [row.id, row]));
    // The customer's own sentence: the old down() replaced it with the term's name.
    expect(byId.get(ids['days45'])).toMatchObject({ text: 'Neto 45', days: 45 });
    expect(byId.get(ids['days12'])).toMatchObject({ text: null, days: 40 });
    expect(byId.get(ids['contradicts'])).toMatchObject({ text: '50% anticipo, resto a 60', days: 30 });
    expect(byId.get(ids['vague'])).toMatchObject({ text: 'a convenir', days: null });
    expect(
      (await q.query(`SELECT default_payment_term_days AS days FROM organization_settings WHERE organization_id = $1`, [org]))[0].days,
    ).toBe(15);
    expect((await q.query(`SELECT payment_term_days AS days FROM suppliers WHERE id = $1`, [ids['supplier']]))[0].days).toBe(90);
    expect((await q.query(`SELECT permissions FROM roles WHERE id = $1`, [ids['treasurer']]))[0].permissions).toBe('treasury:view,bills:view');

    // Forward again, so the rest of this transaction sees the schema the application expects.
    await migration.up(q);
    await views.up(q);
  });
});
