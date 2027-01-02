import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { PurchaseBillsStateTheirSupplier1790204300000 } from './database/migrations/1790204300000-PurchaseBillsStateTheirSupplier';

/**
 * A purchase bill states who it was with (PurchaseBillsStateTheirSupplier1790204300000, L-8c): the
 * supplier's name, their identifier with the document it is and the state that issued it, and
 * where they are established, frozen once the bill leaves its draft. Its duplicate key is its own
 * number's. The migration stops, changing nothing, where which document a bill carried cannot be
 * told, naming the rows.
 *
 * Runs on a database of its own, migrated to just before this migration, each step in a transaction
 * of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('PurchaseBillsStateTheirSupplier migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let organizationId: string;
  const migration = new PurchaseBillsStateTheirSupplier1790204300000();

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));
  const failureOf = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error: Error & { code?: string }) => ({
        code: error.code,
        message: error.message,
      }),
    );

  const supplier = async (
    name: string,
    taxId: string | null,
    country: string | null,
  ) =>
    (
      await ds.query(
        `INSERT INTO suppliers (organization_id, name, "taxId", identity_document_type_code, identity_document_country, country)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          organizationId,
          name,
          taxId,
          taxId ? 'RNC' : null,
          taxId ? 'DO' : null,
          country,
        ],
      )
    )[0].id as string;
  /** A bill as the previous version wrote it: the supplier by reference only. */
  const legacyBill = async (
    vendorId: string,
    status = 'OPEN',
    number: string | null = null,
  ) =>
    (
      await ds.query(
        `INSERT INTO vendor_bills (organization_id, vendor_id, date, "dueDate", total, total_in_base_currency, version, status, currency_code, supplier_fiscal_number)
         VALUES ($1, $2, '2026-10-10', '2026-11-10', 100, 100, 1, $3, 'DOP', $4) RETURNING id`,
        [organizationId, vendorId, status, number],
      )
    )[0].id as string;
  /** A bill as this version writes it: the supplier copied from their record. */
  const bill = async (vendorId: string, status = 'OPEN') =>
    (
      await ds.query(
        `INSERT INTO vendor_bills (organization_id, vendor_id, date, "dueDate", total, total_in_base_currency, version, status, currency_code,
                                   supplier_name, supplier_tax_id, supplier_tax_id_type, supplier_tax_id_country, supplier_country)
         SELECT $1, s.id, '2026-10-10', '2026-11-10', 100, 100, 1, $3, 'DOP',
                s.name, s."taxId", s.identity_document_type_code, s.identity_document_country, s.country
           FROM suppliers s WHERE s.id = $2
         RETURNING id`,
        [organizationId, vendorId, status],
      )
    )[0].id as string;
  const billOf = async (id: string) =>
    (
      await ds.query(
        `SELECT supplier_name, supplier_tax_id, supplier_tax_id_type, supplier_tax_id_country, supplier_country, issuer_tax_key
           FROM vendor_bills WHERE id = $1`,
        [id],
      )
    )[0];
  const submission = async (vendorBillId: string, status: string) =>
    ds.query(
      `INSERT INTO fiscal_submissions (organization_id, vendor_bill_id, country_code, regime, status)
       VALUES ($1, $2, 'DO', 'DGII e-CF', $3)`,
      [organizationId, vendorBillId, status],
    );
  const columns = async () =>
    (
      await ds.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'vendor_bills' AND column_name LIKE 'supplier\\_%' AND column_name NOT IN ('supplier_fiscal_number', 'supplier_fiscal_key', 'supplier_invoice_number', 'supplier_invoice_key')
          ORDER BY 1`,
      )
    ).map((row: { column_name: string }) => row.column_name);

  let local: string;
  let abroad: string;
  /** A bill whose number is not its supplier record's: the previous version cannot tell it apart. */
  let keyedByItsNumber: string;

  beforeAll(async () => {
    probe = await openMigrationProbe(
      'purchase_bills_state_their_supplier',
      migration,
    );
    ds = probe.dataSource;
    organizationId = await createTestOrganization(ds, 'QA-L8c proveedor');
    local = await supplier('QA Suplidor Local', '101010632', 'do');
    abroad = await supplier('QA Supplier Inc', null, 'US');
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it('stops on a bill whose supplier no longer holds the number it was recorded with, naming it and changing nothing', async () => {
    const renumbered = await supplier(
      'QA Suplidor Renumerado',
      '130862346',
      'DO',
    );
    const bill = await legacyBill(renumbered);
    await ds.query(`UPDATE suppliers SET "taxId" = '131190316' WHERE id = $1`, [
      renumbered,
    ]);

    const stopped = await failureOf(run('up'));
    expect(stopped?.message).toContain(
      '1 bill(s) were recorded with a number their supplier no longer holds',
    );
    expect(stopped?.message).toContain(bill);
    expect(await columns()).toEqual([]);

    await ds.query(`DELETE FROM vendor_bills WHERE id = $1`, [bill]);
    await ds.query(`DELETE FROM suppliers WHERE id = $1`, [renumbered]);
  });

  it('stops on a supplier whose country is not a country code, naming it', async () => {
    const vague = await supplier('QA Suplidor Vago', null, 'd1');
    const stopped = await failureOf(run('up'));
    expect(stopped?.message).toContain(vague);
    expect(await columns()).toEqual([]);
    await ds.query(`DELETE FROM suppliers WHERE id = $1`, [vague]);
  });

  it('gives every bill its supplier as recorded, and the supplier a country in capitals', async () => {
    const posted = await legacyBill(local, 'OPEN', 'B0100000001');
    const foreign = await legacyBill(abroad);
    await run('up');

    expect(await columns()).toEqual([
      'supplier_country',
      'supplier_name',
      'supplier_tax_id',
      'supplier_tax_id_country',
      'supplier_tax_id_type',
    ]);
    expect(await billOf(posted)).toEqual({
      supplier_name: 'QA Suplidor Local',
      supplier_tax_id: '101010632',
      supplier_tax_id_type: 'RNC',
      supplier_tax_id_country: 'DO',
      supplier_country: 'DO',
      issuer_tax_key: '101010632',
    });
    expect(await billOf(foreign)).toMatchObject({
      supplier_name: 'QA Supplier Inc',
      supplier_tax_id: null,
      supplier_tax_id_type: null,
      supplier_country: 'US',
    });
    expect(
      (
        await ds.query(`SELECT country FROM suppliers WHERE id = $1`, [local])
      )[0].country,
    ).toBe('DO');
    await expect(
      ds.query(`UPDATE suppliers SET country = 'do' WHERE id = $1`, [local]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses a bill that names no one, a number without its document, an unknown document, or a country that is no code', async () => {
    /** Whether the database takes the bill, leaving nothing behind. */
    const insert = async (values: Record<string, string | null>) => {
      const runner = ds.createQueryRunner();
      await runner.startTransaction();
      try {
        return await failureOf(
          runner.query(
            `INSERT INTO vendor_bills (organization_id, vendor_id, date, "dueDate", total, total_in_base_currency, version, status, currency_code,
                                       supplier_name, supplier_tax_id, supplier_tax_id_type, supplier_tax_id_country, supplier_country)
             VALUES ($1, $2, '2026-10-10', '2026-11-10', 100, 100, 1, 'DRAFT', 'DOP', $3, $4, $5, $6, $7)`,
            [
              organizationId,
              local,
              values['name'] ?? null,
              values['taxId'] ?? null,
              values['type'] ?? null,
              values['issuer'] ?? null,
              values['country'] ?? null,
            ],
          ),
        );
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
    };
    expect(
      await insert({
        name: 'QA Suplidor Local',
        taxId: '101010632',
        type: 'RNC',
        issuer: 'DO',
        country: 'DO',
      }),
    ).toBeNull();
    expect(await insert({ name: 'QA Supplier Inc', country: 'US' })).toBeNull();
    expect(await insert({})).toMatchObject({ code: '23502' });
    expect(await insert({ name: '   ' })).toMatchObject({ code: '23514' });
    expect(await insert({ name: 'QA', taxId: '101010632' })).toMatchObject({
      code: '23514',
    });
    expect(
      await insert({ name: 'QA', type: 'RNC', issuer: 'DO' }),
    ).toMatchObject({ code: '23514' });
    expect(
      await insert({
        name: 'QA',
        taxId: '101010632',
        type: 'PASAPORTE_X',
        issuer: 'DO',
      }),
    ).toMatchObject({ code: '23503' });
    expect(await insert({ name: 'QA', country: 'us' })).toMatchObject({
      code: '23514',
    });
  });

  it('keys a bill by the number it carries, not by its supplier record', async () => {
    keyedByItsNumber = await bill(local, 'DRAFT');
    await ds.query(
      `UPDATE vendor_bills SET supplier_tax_id = '1-31-19031-6', supplier_tax_id_type = 'RNC', supplier_tax_id_country = 'DO' WHERE id = $1`,
      [keyedByItsNumber],
    );
    expect((await billOf(keyedByItsNumber)).issuer_tax_key).toBe('131190316');
  });

  it('keeps the supplier of a bill out of its draft as it was recorded; a draft changes freely', async () => {
    const other = await supplier('QA Otro Suplidor', '130862346', 'DO');
    const draft = await bill(local, 'DRAFT');
    await ds.query(
      `UPDATE vendor_bills SET vendor_id = $2, supplier_name = 'QA Otro Suplidor', supplier_tax_id = '130862346' WHERE id = $1`,
      [draft, other],
    );
    expect(await billOf(draft)).toMatchObject({
      supplier_name: 'QA Otro Suplidor',
      issuer_tax_key: '130862346',
    });

    const posted = await bill(local, 'OPEN');
    for (const change of [
      `supplier_name = 'QA Nombre Nuevo'`,
      `vendor_id = '${other}'`,
      `supplier_tax_id = NULL, supplier_tax_id_type = NULL, supplier_tax_id_country = NULL`,
      `supplier_country = 'US'`,
    ]) {
      expect(
        await failureOf(
          ds.query(`UPDATE vendor_bills SET ${change} WHERE id = $1`, [posted]),
        ),
      ).toMatchObject({
        code: '23514',
        message: expect.stringContaining(
          'no se puede cambiar fuera del borrador',
        ),
      });
    }
    // The deliberate exception of every fiscal record.
    await ds.transaction(async (manager) => {
      await manager.query(
        `SELECT set_config('virtex.fiscal_retention_override', 'on', true)`,
      );
      await manager.query(
        `UPDATE vendor_bills SET supplier_name = 'QA Corregido' WHERE id = $1`,
        [posted],
      );
    });
    expect((await billOf(posted)).supplier_name).toBe('QA Corregido');
  });

  it('lets a bill the company documents itself take its supplier again, exactly as recorded, until its document is accepted', async () => {
    const informal = await supplier('QA Juana Pérez', '131190316', 'DO');
    const purchase = await bill(informal, 'OPEN');
    const retake = () =>
      failureOf(
        ds.query(
          `UPDATE vendor_bills b
              SET supplier_name = s.name, supplier_tax_id = s."taxId", supplier_tax_id_type = s.identity_document_type_code,
                  supplier_tax_id_country = s.identity_document_country, supplier_country = s.country
             FROM suppliers s WHERE s.id = b.vendor_id AND b.id = $1`,
          [purchase],
        ),
      );
    await ds.query(
      `UPDATE suppliers SET name = 'QA Juana Pérez Mora' WHERE id = $1`,
      [informal],
    );
    // Documented by the supplier, with no document of the company's own: nothing to build again.
    expect(await retake()).toMatchObject({ code: '23514' });

    await submission(purchase, 'REJECTED');
    expect(await retake()).toBeNull();
    expect((await billOf(purchase)).supplier_name).toBe('QA Juana Pérez Mora');
    // Only the record as it stands: not a name of someone's choosing.
    expect(
      await failureOf(
        ds.query(
          `UPDATE vendor_bills SET supplier_name = 'QA Cualquiera' WHERE id = $1`,
          [purchase],
        ),
      ),
    ).toMatchObject({
      code: '23514',
    });

    // Sent again and accepted: the same submission (`UQ_fiscal_submissions_vendor_bill`).
    await ds.query(
      `UPDATE fiscal_submissions SET status = 'ACCEPTED' WHERE vendor_bill_id = $1`,
      [purchase],
    );
    await ds.query(
      `UPDATE suppliers SET name = 'QA Juana Pérez Mora de León' WHERE id = $1`,
      [informal],
    );
    expect(await retake()).toMatchObject({ code: '23514' });
    expect((await billOf(purchase)).supplier_name).toBe('QA Juana Pérez Mora');
  });

  it('goes back, keying new bills by their supplier again, and forward again', async () => {
    await run('down');
    expect(await columns()).toEqual([]);
    const previous = await legacyBill(local);
    expect(
      (
        await ds.query(
          `SELECT issuer_tax_key FROM vendor_bills WHERE id = $1`,
          [previous],
        )
      )[0].issuer_tax_key,
    ).toBe('101010632');

    // What going back loses: which number a bill stated apart from its supplier's. Forward again, the
    // migration names it rather than guess.
    expect((await failureOf(run('up')))?.message).toContain(keyedByItsNumber);
    await ds.query(`DELETE FROM vendor_bills WHERE id = $1`, [
      keyedByItsNumber,
    ]);
    await run('up');
    expect(await billOf(previous)).toMatchObject({
      supplier_name: 'QA Suplidor Local',
      supplier_tax_id_type: 'RNC',
      supplier_country: 'DO',
    });
  });
});
