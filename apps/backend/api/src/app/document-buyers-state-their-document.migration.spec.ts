import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { DocumentBuyersStateTheirDocument1790203770000 } from './database/migrations/1790203770000-DocumentBuyersStateTheirDocument';

/**
 * An invoice and a till sale name their buyer by a number and the document it is, or by neither
 * (DocumentBuyersStateTheirDocument1790203770000, L-8b).
 *
 * Runs on a database of its own, migrated to just before this migration. Invoices are written there
 * as the old check allowed them — a number with no document — and till sales as their table held
 * them, a number alone. Then the migration runs forward, back and forward again, each step in a
 * transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('DocumentBuyersStateTheirDocument migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let company: string;
  let typedCustomer: string;
  const migration = new DocumentBuyersStateTheirDocument1790203770000();

  const failure = (error: { code?: string; constraint?: string }) =>
    `${error.code}: ${error.constraint ?? ''}`;
  const outcome = (sql: string, values: unknown[]) =>
    ds.query(sql, values).then(() => 'accepted', failure);
  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));

  let serial = 0;
  const invoice = (
    taxId: string | null,
    type: string | null,
    country: string | null,
    customerId = typedCustomer,
  ) =>
    outcome(
      `INSERT INTO invoices (organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             currency_code, total_in_base_currency, version, customer_id,
                             customer_tax_id, customer_tax_id_type, customer_tax_id_country)
       VALUES ($1, $2, 'Comprador SRL', '2026-12-01', '2026-12-31', 100, 18, 118, 'DOP', 118, 1, $3, $4, $5, $6)`,
      [company, `FAC-${++serial}`, customerId, taxId, type, country],
    );
  const sale = (taxId: string | null, ...document: Array<string | null>) =>
    document.length === 0
      ? outcome(
          `INSERT INTO pos_sales (organization_id, "terminalId", "customerName", customer_tax_id) VALUES ($1, 'main', 'Comprador SRL', $2)`,
          [company, taxId],
        )
      : outcome(
          `INSERT INTO pos_sales (organization_id, "terminalId", "customerName", customer_tax_id, customer_tax_id_type, customer_tax_id_country)
           VALUES ($1, 'main', 'Comprador SRL', $2, $3, $4)`,
          [company, taxId, document[0], document[1]],
        );
  const customer = async (
    taxId: string,
    type: string,
    country: string,
  ): Promise<string> => {
    const [row] = await ds.query(
      `INSERT INTO customers (organization_id, "companyName", email, "taxId", identity_document_type_code, identity_document_country)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        company,
        `Cliente ${++serial}`,
        `c${serial}@example.test`,
        taxId,
        type,
        country,
      ],
    );
    return row.id;
  };
  const wipe = async () => {
    await ds.query(`DELETE FROM invoices WHERE organization_id = $1`, [
      company,
    ]);
    await ds.query(`DELETE FROM pos_sales WHERE organization_id = $1`, [
      company,
    ]);
  };

  beforeAll(async () => {
    probe = await openMigrationProbe(
      'document_buyers_state_their_document',
      migration,
    );
    ds = probe.dataSource;
    company = await createTestOrganization(ds, 'QA-l8b buyers', {
      country: 'DO',
    });
    typedCustomer = await customer('131246796', 'RNC', 'DO');
  });
  afterAll(async () => probe?.drop());

  it('before it, an invoice named a buyer by a number with no document, and a till sale could say nothing else', async () => {
    expect(await invoice('131246796', null, null)).toBe('accepted');
    expect(await invoice('  ', null, null)).toBe('accepted');
    expect(await sale('101234563')).toBe('accepted');
    const [{ columns }] = await ds.query(
      `SELECT count(*)::int AS columns FROM information_schema.columns
        WHERE table_name = 'pos_sales' AND column_name IN ('customer_tax_id_type', 'customer_tax_id_country')`,
    );
    expect(columns).toBe(0);
  });

  it('stops on each document whose number has no document it can be read from, names it, and changes nothing', async () => {
    // A customer that has since changed its number: which document the invoice's was is unknown.
    const renamed = await customer('101234563', 'RNC', 'DO');
    expect(await invoice('40150625411', null, null, renamed)).toBe('accepted');
    const untyped: Array<{ row: string }> = await ds.query(
      `SELECT 'invoices ' || id::text AS row FROM invoices WHERE organization_id = $1 AND customer_id = $2
       UNION ALL SELECT 'pos_sales ' || id::text FROM pos_sales WHERE organization_id = $1 AND customer_tax_id IS NOT NULL`,
      [company, renamed],
    );
    expect(untyped).toHaveLength(2);
    const refusal = await run('up').then(
      () => null,
      (error: Error) => error.message,
    );
    expect(refusal).toContain(
      '2 document(s) name their buyer by a number without its document',
    );
    for (const { row } of untyped) expect(refusal).toContain(row);
    // Nothing moved: the old check is still the one in force, and the invoice kept no document.
    expect(await invoice('131246796', null, null)).toBe('accepted');
    const [{ typed }] = await ds.query(
      `SELECT count(*)::int AS typed FROM invoices WHERE organization_id = $1 AND customer_tax_id_type IS NOT NULL`,
      [company],
    );
    expect(typed).toBe(0);
  });

  it("reads a blank number as no number, and an invoice that names its customer by the customer's number takes its document", async () => {
    await wipe();
    expect(await invoice('131246796', null, null)).toBe('accepted');
    expect(await invoice('', null, null)).toBe('accepted');
    expect(await sale('  ')).toBe('accepted');
    await run('up');
    expect(
      await ds.query(
        `SELECT customer_tax_id, customer_tax_id_type, customer_tax_id_country FROM invoices WHERE organization_id = $1 ORDER BY customer_tax_id NULLS LAST`,
        [company],
      ),
    ).toEqual([
      {
        customer_tax_id: '131246796',
        customer_tax_id_type: 'RNC',
        customer_tax_id_country: 'DO',
      },
      {
        customer_tax_id: null,
        customer_tax_id_type: null,
        customer_tax_id_country: null,
      },
    ]);
    const [{ blank }] = await ds.query(
      `SELECT count(*)::int AS blank FROM pos_sales WHERE organization_id = $1 AND customer_tax_id IS NULL`,
      [company],
    );
    expect(blank).toBe(1);
  });

  it("after it, a buyer's number goes with the document it is, and the document is the catalogue's", async () => {
    const cases: Array<
      [string, string | null, string | null, string | null, string, string]
    > = [
      [
        'a number and no document',
        '131246796',
        null,
        null,
        '23514: CK_invoices_customer_tax_id_document',
        '23514: CK_pos_sales_customer_tax_id_document',
      ],
      [
        'a document and no number',
        null,
        'RNC',
        'DO',
        '23514: CK_invoices_customer_tax_id_document',
        '23514: CK_pos_sales_customer_tax_id_document',
      ],
      [
        'a blank number',
        ' ',
        'RNC',
        'DO',
        '23514: CK_invoices_customer_tax_id_document',
        '23514: CK_pos_sales_customer_tax_id_document',
      ],
      [
        'a code no catalogue declares',
        '131246796',
        'NOT_A_DOCUMENT',
        'DO',
        '23503: FK_invoices_customer_tax_id_document',
        '23503: FK_pos_sales_customer_tax_id_document',
      ],
      // The Dominican code under another country is no document either: the key is the pair.
      [
        'a code its country does not issue',
        '131246796',
        'RNC',
        'CO',
        '23503: FK_invoices_customer_tax_id_document',
        '23503: FK_pos_sales_customer_tax_id_document',
      ],
      ['an RNC', '131246796', 'RNC', 'DO', 'accepted', 'accepted'],
      ['a passport', 'X1234567', 'PASSPORT', 'XX', 'accepted', 'accepted'],
      ['no buyer', null, null, null, 'accepted', 'accepted'],
    ];
    const outcomes: Record<string, [string, string]> = {};
    const expected: Record<string, [string, string]> = {};
    for (const [label, taxId, type, country, onInvoice, onSale] of cases) {
      outcomes[label] = [
        await invoice(taxId, type, country),
        await sale(taxId, type, country),
      ];
      expected[label] = [onInvoice, onSale];
    }
    expect(outcomes).toEqual(expected);
  });

  it('goes back to the previous check, drops the columns the till fills, and forward again', async () => {
    await wipe();
    await run('down');
    expect(await invoice('131246796', null, null)).toBe('accepted');
    expect(await sale('101234563')).toBe('accepted');
    await wipe();
    await run('up');
    expect(await invoice('131246796', null, null)).toBe(
      '23514: CK_invoices_customer_tax_id_document',
    );
    expect(await sale('101234563', 'RNC', 'DO')).toBe('accepted');
  });
});
