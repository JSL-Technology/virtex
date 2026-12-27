import { DataSource, EntityManager } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openTestDataSource,
  purgeFiscalRecords,
} from '../common/database/testing/integration-db';

/**
 * An issued invoice is frozen inside the database once the transaction that issued it commits
 * (IssuedInvoiceSnapshotImmutable1790131200000). Every statement here is plain SQL on purpose:
 * the guard must hold whatever path writes, not only the service that already refuses.
 */
// AUDIT-005: administrator by design — the subject is the trigger that freezes an issued invoice, which must hold against every path that writes, the schema's owner included; plain SQL as the owner is the strongest writer there is.
describeWithDb('an issued invoice is an immutable snapshot', () => {
  let ds: DataSource;
  let organizationId: string;
  let customerId: string;
  const created: string[] = [];

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'QA-SNAPSHOT');
    const [customer] = await ds.query(
      `INSERT INTO customers (organization_id, "companyName") VALUES ($1, 'QA Cliente') RETURNING id`,
      [organizationId],
    );
    customerId = customer.id;
  });

  afterAll(async () => {
    if (ds?.isInitialized && created.length > 0) {
      await purgeFiscalRecords(ds, [
        [`DELETE FROM invoice_line_item WHERE "invoiceId" = ANY($1)`, [created]],
        [`DELETE FROM invoices WHERE id = ANY($1)`, [created]],
      ]);
    }
    await dropTestOrganization(ds, organizationId);
  });

  /** An invoice of 1000 + 180 ITBIS with one line, inserted with `status` in one transaction. */
  const insertInvoice = async (status: string, within?: EntityManager): Promise<string> => {
    // The document and its lines are written by one transaction, as the application issues them: a
    // line added by a later one is exactly what the guard refuses.
    if (!within) return ds.transaction((manager) => insertInvoice(status, manager));
    const runner = within;
    const id = await newId(ds);
    created.push(id);
    await runner.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate",
         subtotal, tax, total, balance, status, currency_code, total_in_base_currency, version, customer_id, fiscal_number)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-12-13', '2026-12-13', 1000, 180, 1180, 1180, $4, 'DOP', 1180, 1, $5, $6)`,
      [id, organizationId, `FAC-${id.slice(0, 8)}`, status, customerId, status === 'Draft' ? null : `E31${id.replace(/\D/g, '').padEnd(10, '0').slice(0, 10)}`],
    );
    await runner.query(
      `INSERT INTO invoice_line_item (description, quantity, price, "taxRate", "taxAmount", "invoiceId", line_subtotal, taxable_base)
       VALUES ('Mercancía', 1, 1000, 0.18, 180, $1, 1000, 1000)`,
      [id],
    );
    return id;
  };
  const lineOf = async (invoiceId: string): Promise<string> =>
    (await ds.query(`SELECT id FROM invoice_line_item WHERE "invoiceId" = $1`, [invoiceId]))[0].id;
  const frozen = expect.objectContaining({ message: expect.stringContaining('no se pueden') });

  it('the transaction that issues the document may still complete it, with its lines', async () => {
    await ds.transaction(async (manager) => {
      const id = await insertInvoice('Pending', manager);
      await manager.query(`UPDATE invoices SET tax = 180.00, total = 1180.00 WHERE id = $1`, [id]);
      await manager.query(`UPDATE invoice_line_item SET "taxAmount" = 180.00 WHERE "invoiceId" = $1`, [id]);
    });
  });

  it('a draft stays editable, and the transaction that issues it may adjust it before committing', async () => {
    const id = await insertInvoice('Draft');
    await ds.query(`UPDATE invoices SET total = 1200, tax = 200 WHERE id = $1`, [id]);
    await ds.query(`DELETE FROM invoice_line_item WHERE "invoiceId" = $1`, [id]);
    await ds.transaction(async (manager) => {
      await manager.query(`UPDATE invoices SET status = 'Pending', total = 1180, tax = 180 WHERE id = $1`, [id]);
      await manager.query(
        `INSERT INTO invoice_line_item (description, quantity, price, "taxRate", "taxAmount", "invoiceId", line_subtotal, taxable_base)
         VALUES ('Mercancía', 1, 1000, 0.18, 180, $1, 1000, 1000)`,
        [id],
      );
    });
    await expect(ds.query(`UPDATE invoices SET total = 1, tax = 0 WHERE id = $1`, [id])).rejects.toEqual(frozen);
  });

  it('after it commits, no amount, total, rate or currency of the document can change', async () => {
    const id = await insertInvoice('Pending');
    for (const assignment of [
      'total = 1181',
      'tax = 181',
      'subtotal = 999',
      'net_receivable = 1',
      'exchange_rate = 2',
      "currency_code = 'USD'",
      'total_in_base_currency = 1',
      `"issueDate" = '2026-12-14'`,
      "type = 'CREDIT_NOTE'",
    ]) {
      await expect(ds.query(`UPDATE invoices SET ${assignment} WHERE id = $1`, [id])).rejects.toEqual(frozen);
    }
    await expect(ds.query(`UPDATE invoices SET status = 'Draft' WHERE id = $1`, [id])).rejects.toMatchObject({
      message: expect.stringContaining('no puede volver a borrador'),
    });
  });

  it('nor can its lines be added, removed or changed', async () => {
    const id = await insertInvoice('Pending');
    const line = await lineOf(id);
    await expect(ds.query(`UPDATE invoice_line_item SET "taxAmount" = 179.99 WHERE id = $1`, [line])).rejects.toEqual(frozen);
    await expect(ds.query(`UPDATE invoice_line_item SET quantity = 2 WHERE id = $1`, [line])).rejects.toEqual(frozen);
    await expect(ds.query(`DELETE FROM invoice_line_item WHERE id = $1`, [line])).rejects.toEqual(frozen);
    await expect(
      ds.query(
        `INSERT INTO invoice_line_item (description, quantity, price, "invoiceId") VALUES ('Extra', 1, 1, $1)`,
        [id],
      ),
    ).rejects.toEqual(frozen);
  });

  it('what happens to a document after issue is still recorded: collections, credits, cost, voiding, reissue', async () => {
    const id = await insertInvoice('Pending');
    const line = await lineOf(id);
    await ds.query(
      `UPDATE invoices SET balance = 0, status = 'Paid', credited_total = 100, cost_of_sale = 500,
         notes = 'Reemitido', fiscal_number = 'E310000009999', customer_tax_id = '101234563', customer_tax_id_type = 'RNC', customer_tax_id_country = 'DO',
         "customerName" = 'QA Corregido'
       WHERE id = $1`,
      [id],
    );
    await ds.query(`UPDATE invoice_line_item SET credited_quantity = 0.5, unit_cost = 500 WHERE id = $1`, [line]);
    await ds.query(`UPDATE invoices SET status = 'Void', voided_at = now(), void_reason = 'Anulada' WHERE id = $1`, [id]);
  });

  it('the seal is the database’s own: no statement can clear it to reopen the document', async () => {
    const id = await insertInvoice('Pending');
    await expect(
      ds.query(`UPDATE invoices SET sealed_by_transaction = NULL, total = 1 WHERE id = $1`, [id]),
    ).rejects.toEqual(frozen);
    const [{ sealed }] = await ds.query(`SELECT sealed_by_transaction IS NOT NULL AS sealed FROM invoices WHERE id = $1`, [id]);
    expect(sealed).toBe(true);
  });

  it('a correction ordered by the authority goes through the declared exception, and only there', async () => {
    const id = await insertInvoice('Pending');
    await ds.transaction(async (manager) => {
      await manager.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
      await manager.query(`UPDATE invoices SET total = 1180.00 WHERE id = $1`, [id]);
    });
    await expect(ds.query(`UPDATE invoices SET total = 1 WHERE id = $1`, [id])).rejects.toEqual(frozen);
  });

  describe('a till sale (PosDocumentsSnapshotImmutable1790131300000)', () => {
    const ring = async () => {
      const id = await newId(ds);
      await ds.query(
        `INSERT INTO pos_sales (id, organization_id, "terminalId", items, subtotal, tax, total, payments, fiscal_number)
         VALUES ($1, $2, 'T1', '[{"productName":"Café","price":100,"quantity":1,"taxRate":0.18,"lineSubtotal":100,"lineTax":18}]',
                 100, 18, 118, '[{"method":"cash","amount":118}]', $3)`,
        [id, organizationId, `E32${id.replace(/\D/g, '').padEnd(10, '0').slice(0, 10)}`],
      );
      return id;
    };
    const tillFrozen = expect.objectContaining({ message: expect.stringContaining('no se puede modificar') });

    it('keeps what was charged and tendered as it was rung up', async () => {
      const id = await ring();
      for (const assignment of [
        'total = 117',
        'tax = 17',
        `items = '[]'`,
        `payments = '[{"method":"card","amount":118}]'`,
        'change_due = 5',
        `"terminalId" = 'T2'`,
      ]) {
        await expect(ds.query(`UPDATE pos_sales SET ${assignment} WHERE id = $1`, [id])).rejects.toEqual(tillFrozen);
      }
    });

    it('still records its life: voiding, fiscal rejection, synchronisation', async () => {
      const id = await ring();
      await ds.query(
        `UPDATE pos_sales SET status = 'CANCELLED', voided_at = now(), void_reason = 'Error de caja',
           fiscal_rejected_at = now(), offline_synced_at = now() WHERE id = $1`,
        [id],
      );
    });
  });
});
