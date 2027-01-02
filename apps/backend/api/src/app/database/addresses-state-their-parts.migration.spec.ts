import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from '../common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from '../common/database/testing/migration-probe';
import { AddressesStateTheirParts1790204500000 } from './migrations/1790204500000-AddressesStateTheirParts';

/**
 * Every stored address follows the model of its country (AddressesStateTheirParts1790204500000,
 * F-53a). The migration brings a customer's country to its code and a division to its code where
 * it is only in other letters; it STOPS, changing nothing, on a country or a division that is not
 * one, naming the row; it adds the parts of the street line and the locality's code, with the
 * constraints that hold them to their market; and the pending signup's functions take and return
 * them. Its `down` puts the schema and the functions back as they were.
 *
 * Runs on a database of its own, migrated to just before this migration, each step in a
 * transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('AddressesStateTheirParts migration', () => {
  jest.setTimeout(180_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let organizationId: string;
  const migration = new AddressesStateTheirParts1790204500000();

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));
  const failureOf = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (
        error: Error & { driverError?: { code?: string; constraint?: string } },
      ) => ({
        code: error.driverError?.code,
        constraint: error.driverError?.constraint,
        message: error.message,
      }),
    );
  const customer = async (country: string | null, state: string | null) =>
    (
      await ds.query(
        `INSERT INTO customers (organization_id, "companyName", country, "stateOrProvince") VALUES ($1, 'QA-f53a cliente', $2, $3) RETURNING id`,
        [organizationId, country, state],
      )
    )[0].id as string;
  const addressOf = async (id: string) =>
    (
      await ds.query(
        `SELECT country, "stateOrProvince" AS state FROM customers WHERE id = $1`,
        [id],
      )
    )[0];
  const columnsOf = async (table: string) =>
    (
      await ds.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = $1 AND column_name ~ '(address_number|address_complement|address_district|locality_code)$'
          ORDER BY 1`,
        [table],
      )
    ).map((row: { column_name: string }) => row.column_name);
  const constraints = async () =>
    (
      await ds.query(
        `SELECT conname FROM pg_constraint WHERE conname ~ '^CHK_(organizations|customers|invoices)_(address_market|division_coded|customer_address_market|customer_division_coded|country_iso)$' ORDER BY 1`,
      )
    ).map((row: { conname: string }) => row.conname);
  const claimColumns = async () =>
    (
      await ds.query(
        `SELECT unnest(proargnames) AS name FROM pg_proc WHERE proname = 'pending_registration_claim' AND pronamespace = 'public'::regnamespace`,
      )
    )
      .map((row: { name: string }) => row.name)
      .filter((name: string) => /address|locality|city|state/.test(name));

  beforeAll(async () => {
    probe = await openMigrationProbe('addresses_state_their_parts', migration);
    ds = probe.dataSource;
    organizationId = await createTestOrganization(ds, 'QA-f53a migración', {
      country: 'BR',
    });
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it('stops on a country or a division that is not one, naming each, and changes nothing', async () => {
    const spanish = await customer('Spain', null);
    const unreadable = await customer('BR', 'São Paulo');
    const lowered = await customer(' br ', 'sp');

    const failure = await failureOf(run('up'));

    expect(failure?.message).toContain(
      `customer ${spanish}: country «Spain» is not an ISO 3166-1 code`,
    );
    expect(failure?.message).toContain(
      `customer ${unreadable}: «São Paulo» is not a division of BR`,
    );
    expect(failure?.message).not.toContain(lowered);
    // The transaction is undone whole: the normalisation too, and no column or constraint is left.
    expect(await addressOf(lowered)).toEqual({ country: ' br ', state: 'sp' });
    expect(await columnsOf('customers')).toEqual([]);
    expect(await constraints()).toEqual([]);
    await ds.query(`DELETE FROM customers WHERE id IN ($1, $2)`, [
      spanish,
      unreadable,
    ]);
  });

  it('brings a country and a division to their codes, and holds each address to its market from then on', async () => {
    const lowered = await customer(' br ', 'sp');
    const foreign = await customer('es', 'Madrid');

    await run('up');

    expect(await addressOf(lowered)).toEqual({ country: 'BR', state: 'SP' });
    // Spain is no market of the product: its division is text, kept as it was written.
    expect(await addressOf(foreign)).toEqual({
      country: 'ES',
      state: 'Madrid',
    });
    for (const table of [
      'organizations',
      'customers',
      'pending_registrations',
    ]) {
      expect(await columnsOf(table)).toEqual([
        'address_complement',
        'address_district',
        'address_number',
        'locality_code',
      ]);
    }
    expect(await columnsOf('invoices')).toEqual([
      'customer_address_complement',
      'customer_address_district',
      'customer_address_number',
      'customer_locality_code',
    ]);
    expect(await constraints()).toEqual([
      'CHK_customers_address_market',
      'CHK_customers_country_iso',
      'CHK_customers_division_coded',
      'CHK_invoices_customer_address_market',
      'CHK_invoices_customer_division_coded',
      'CHK_organizations_address_market',
      'CHK_organizations_division_coded',
    ]);

    await ds.query(
      `UPDATE customers SET address_number = '1578', address_district = 'Bela Vista', locality_code = '3550308' WHERE id = $1`,
      [lowered],
    );
    expect(
      await failureOf(
        ds.query(
          `UPDATE customers SET locality_code = '3304557' WHERE id = $1`,
          [lowered],
        ),
      ),
    ).toMatchObject({
      code: '23514',
      constraint: 'CHK_customers_address_market',
    });
    expect(
      await failureOf(
        ds.query(`UPDATE customers SET address_number = '1' WHERE id = $1`, [
          foreign,
        ]),
      ),
    ).toMatchObject({
      code: '23514',
      constraint: 'CHK_customers_address_market',
    });
    expect(await claimColumns()).toEqual([
      'address',
      'address_number',
      'address_complement',
      'address_district',
      'city',
      'locality_code',
      'state',
    ]);
    await ds.query(`DELETE FROM customers WHERE id IN ($1, $2)`, [
      lowered,
      foreign,
    ]);
  });

  it('goes back to the addresses and the functions as they were', async () => {
    await run('down');

    for (const table of [
      'organizations',
      'customers',
      'pending_registrations',
    ]) {
      expect(await columnsOf(table)).toEqual([]);
    }
    expect(await columnsOf('invoices')).toEqual([]);
    expect(await constraints()).toEqual([]);
    expect(await claimColumns()).toEqual(['address', 'city', 'state']);
    // What the former schema allowed, it allows again.
    const named = await customer('Brasil', 'São Paulo');
    await ds.query(`DELETE FROM customers WHERE id = $1`, [named]);
  });
});
