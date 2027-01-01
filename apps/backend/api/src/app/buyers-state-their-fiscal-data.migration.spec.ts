import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { BuyersStateTheirFiscalData1790203800000 } from './database/migrations/1790203800000-BuyersStateTheirFiscalData';

/**
 * A customer answers the fiscal data its company's authority has the company state about a buyer,
 * and a document freezes that answer (BuyersStateTheirFiscalData1790203800000, L-8b3b).
 *
 * Runs on a database of its own, migrated to just before this migration: customers and invoices are
 * written as the tables took them, and the migration runs forward, back and forward again, each step
 * in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('BuyersStateTheirFiscalData migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  const migration = new BuyersStateTheirFiscalData1790203800000();

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));
  const refusal = (sql: string, params: unknown[]) =>
    ds.query(sql, params).then(
      () => 'accepted',
      (error: { code?: string; constraint?: string }) =>
        `${error.code}: ${error.constraint ?? ''}`,
    );

  let serial = 0;
  const customer = async (
    company: string,
    finalConsumer = false,
  ): Promise<string> => {
    const [{ id }] = await ds.query(
      `INSERT INTO customers (organization_id, "companyName", email, is_final_consumer) VALUES ($1, $2, $3, $4) RETURNING id`,
      [
        company,
        `Cliente ${++serial}`,
        `l8b3b-${serial}@example.test`,
        finalConsumer,
      ],
    );
    return id;
  };
  const invoice = async (
    company: string,
    buyer: string,
    status: string,
  ): Promise<string> => {
    const [{ id }] = await ds.query(
      `INSERT INTO invoices (organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             currency_code, total_in_base_currency, version, customer_id, status)
       VALUES ($1, $2, 'Comprador', '2026-12-01', '2026-12-31', 100, 21, 121, 'ARS', 121, 1, $3, $4) RETURNING id`,
      [company, `L8B3B-${++serial}`, buyer, status],
    );
    return id;
  };

  let argentine: string;
  let dominican: string;
  let arConsumer: string;
  let doConsumer: string;
  let arBuyer: string;
  let draftToConsumer: string;
  let issuedToConsumer: string;

  beforeAll(async () => {
    probe = await openMigrationProbe(
      'buyers_state_their_fiscal_data',
      migration,
    );
    ds = probe.dataSource;
    argentine = await createTestOrganization(ds, 'QA-l8b3b AR', {
      country: 'AR',
    });
    dominican = await createTestOrganization(ds, 'QA-l8b3b DO', {
      country: 'DO',
    });
    // Their «Consumidor final», as provisioning writes it.
    arConsumer = await customer(argentine, true);
    doConsumer = await customer(dominican, true);
    arBuyer = await customer(argentine);
    draftToConsumer = await invoice(argentine, arConsumer, 'Draft');
    issuedToConsumer = await invoice(argentine, arConsumer, 'Pending');
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it('answers condition 5 for the Argentine «Consumidor final», freezes it on its draft, and nothing else', async () => {
    await run('up');
    const profiles = await ds.query(
      `SELECT id, fiscal_profile FROM customers WHERE id = ANY($1)`,
      [[arConsumer, doConsumer, arBuyer]],
    );
    const byId = new Map(
      profiles.map((row: { id: string; fiscal_profile: unknown }) => [
        row.id,
        row.fiscal_profile,
      ]),
    );
    expect(byId.get(arConsumer)).toEqual({ condicionIva: '5' });
    // A Dominican one is asked nothing; another Argentine buyer cannot be read off anything.
    expect(byId.get(doConsumer)).toEqual({});
    expect(byId.get(arBuyer)).toEqual({});

    const frozen = await ds.query(
      `SELECT id, customer_fiscal_profile FROM invoices WHERE id = ANY($1)`,
      [[draftToConsumer, issuedToConsumer]],
    );
    const onDocument = new Map(
      frozen.map((row: { id: string; customer_fiscal_profile: unknown }) => [
        row.id,
        row.customer_fiscal_profile,
      ]),
    );
    expect(onDocument.get(draftToConsumer)).toEqual({ condicionIva: '5' });
    // An issued document states what it was issued with: nothing.
    expect(onDocument.get(issuedToConsumer)).toEqual({});
  });

  it('holds a JSON object of strings in both columns, and nothing else', async () => {
    expect(
      await refusal(
        `UPDATE customers SET fiscal_profile = '{"condicionIva": "1"}' WHERE id = $1`,
        [arBuyer],
      ),
    ).toBe('accepted');
    expect(
      await refusal(
        `UPDATE customers SET fiscal_profile = '{"condicionIva": 1}' WHERE id = $1`,
        [arBuyer],
      ),
    ).toBe('23514: CK_customers_fiscal_profile');
    expect(
      await refusal(
        `UPDATE customers SET fiscal_profile = '["1"]' WHERE id = $1`,
        [arBuyer],
      ),
    ).toBe('23514: CK_customers_fiscal_profile');
    expect(
      await refusal(
        `UPDATE customers SET fiscal_profile = NULL WHERE id = $1`,
        [arBuyer],
      ),
    ).toBe('23502: ');
    expect(
      await refusal(
        `UPDATE invoices SET customer_fiscal_profile = '{"condicionIva": true}' WHERE id = $1`,
        [draftToConsumer],
      ),
    ).toBe('23514: CK_invoices_customer_fiscal_profile');
    expect(
      await refusal(
        `UPDATE invoices SET customer_fiscal_profile = '"5"' WHERE id = $1`,
        [draftToConsumer],
      ),
    ).toBe('23514: CK_invoices_customer_fiscal_profile');
  });

  it('goes back and forward again', async () => {
    await run('down');
    expect(
      await ds.query(
        `SELECT count(*)::int AS n FROM information_schema.columns
          WHERE (table_name, column_name) IN (('customers', 'fiscal_profile'), ('invoices', 'customer_fiscal_profile'))`,
      ),
    ).toEqual([{ n: 0 }]);
    await run('up');
    expect(
      await ds.query(
        `SELECT conname FROM pg_constraint WHERE conname IN ('CK_customers_fiscal_profile', 'CK_invoices_customer_fiscal_profile') ORDER BY 1`,
      ),
    ).toEqual([
      { conname: 'CK_customers_fiscal_profile' },
      { conname: 'CK_invoices_customer_fiscal_profile' },
    ]);
  });
});
