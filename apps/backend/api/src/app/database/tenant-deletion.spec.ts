import { DataSource } from 'typeorm';
import { APPLICATION_SCHEMAS } from '../shared/tenancy/tenant-table-classification';

/**
 * A tenant with a full history can be deleted.
 *
 * ## Why this has to be a real delete of a real tenant
 *
 * The failure is a foreign key whose action is wrong, and PostgreSQL only reveals it when it
 * actually walks the cascade — the order in which it clears children is not specified, so reading
 * the schema tells you a constraint *may* block the delete, never that it will. Nothing short of
 * inserting a tenant with every kind of row it can own and deleting it proves the thing works.
 *
 * `TenantDeletionFinance1788700600000` repointed the general ledger's constraints. It did not
 * establish that the delete then succeeded, and it did not: twelve `RESTRICT`/`NO ACTION` edges
 * remained between tables that both descend from `organizations`, so a tenant with a bank account,
 * an invoice for a stocked product, a collection, a quote or an audit adjustment still could not be
 * removed. The consequence is not academic — offboarding a customer, honouring an erasure request
 * under Brazil's LGPD or a state privacy statute, and cleaning up trial tenants all failed with a
 * foreign-key error and the data still in place.
 *
 * Raw SQL rather than the services, deliberately: the question is what the *schema* permits, and
 * routing through the services would make the answer depend on their validation instead.
 */
const DB_AVAILABLE = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);
const describeWithDb = DB_AVAILABLE ? describe : describe.skip;

// AUDIT-005: administrator by design — the offboarding delete is run by the schema owner, not by the application; what it proves is what the schema's cascades permit.
describeWithDb('tenant deletion', () => {
  jest.setTimeout(120_000);

  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'],
      port: Number(process.env['DB_PORT'] ?? 5432),
      username: process.env['DB_USERNAME'],
      password: process.env['DB_PASSWORD'] || undefined,
      database: process.env['DB_NAME'],
      synchronize: false,
      logging: false,
      entities: [`${__dirname}/../**/*.entity.{js,ts}`],
    });
    await dataSource.initialize();
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  /**
   * One tenant carrying every kind of row that has ever blocked its own deletion.
   *
   * Ids are generated per run so the suite can run beside itself, and everything is created inside
   * the caller's transaction so a failure leaves nothing behind.
   */
  async function seedTenant(query: (sql: string, params?: unknown[]) => Promise<unknown>) {
    const ids = await dataSource.query<{ id: string }[]>(
      `SELECT gen_random_uuid() AS id FROM generate_series(1, 16)`,
    );
    const [
      org, customer, product, invoice, creditNote, line, creditLine,
      glAccount, bankA, bankB, transfer, payment, batch, fiscalYear, adjustment, journal,
    ] = ids.map((row) => row.id);

    await query(
      `INSERT INTO organizations (id, legal_name, country, timezone) VALUES ($1, $2, 'DO', 'America/Santo_Domingo')`,
      [org, `Inquilino borrable ${Date.now()}`],
    );
    await query(
      `INSERT INTO customers (id, organization_id, "companyName", email) VALUES ($1, $2, 'Cliente', $3)`,
      [customer, org, `cliente-${customer}@ejemplo.test`],
    );
    await query(
      `INSERT INTO products (id, organization_id, name, price) VALUES ($1, $2, $3, 100)`,
      [product, org, `Producto ${product}`],
    );

    // ── Chart of accounts, a journal and a bank account ──────────────────────
    await query(
      `INSERT INTO accounts (id, organization_id, code, name, type, category, nature, "isPostable", version)
       VALUES ($1, $2, '1101', '{"es":"Efectivo"}'::jsonb, 'ASSET', 'CURRENT_ASSET', 'DEBIT', true, 1)`,
      [glAccount, org],
    );
    await query(
      `INSERT INTO journals (id, organization_id, code, name, type)
       VALUES ($1, $2, 'GENERAL', 'Diario general', 'GENERAL')`,
      [journal, org],
    );
    for (const [id, name] of [[bankA, 'Cuenta A'], [bankB, 'Cuenta B']] as const) {
      await query(
        `INSERT INTO bank_accounts (id, organization_id, gl_account_id, name, currency_code)
         VALUES ($1, $2, $3, $4, 'DOP')`,
        [id, org, glAccount, name],
      );
    }
    await query(
      `INSERT INTO bank_transfers (id, organization_id, from_bank_account_id, to_bank_account_id, amount, amount_received, date, description)
       VALUES ($1, $2, $3, $4, 100, 100, '2026-01-05', 'Traspaso')`,
      [transfer, org, bankA, bankB],
    );

    // ── An invoice for a stocked product, and the credit note that corrects it ─
    const invoiceColumns =
      `(id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate",
        subtotal, tax, total, balance, total_in_base_currency, version, currency_code, customer_id)`;
    await query(
      `INSERT INTO invoices ${invoiceColumns}
       VALUES ($1, $2, $3, 'Cliente', '2026-01-10', '2026-02-10', 100, 0, 100, 0, 100, 1, 'DOP', $4)`,
      [invoice, org, `F-${invoice.slice(0, 8)}`, customer],
    );
    await query(
      `INSERT INTO invoices ${invoiceColumns.slice(0, -1)}, original_invoice_id)
       VALUES ($1, $2, $3, 'Cliente', '2026-01-20', '2026-02-20', -100, 0, -100, 0, -100, 1, 'DOP', $4, $5)`,
      [creditNote, org, `NC-${creditNote.slice(0, 8)}`, customer, invoice],
    );
    for (const [id, parent] of [[line, invoice], [creditLine, creditNote]] as const) {
      await query(
        `INSERT INTO invoice_line_item (id, "invoiceId", "productId", description, quantity, price, line_subtotal)
         VALUES ($1, $2, $3, 'Producto facturado', 1, 100, 100)`,
        [id, parent, product],
      );
    }

    // ── A collection into a bank account, and a payment batch out of one ──────
    await query(
      `INSERT INTO customer_payments (id, organization_id, customer_id, bank_account_id, total_amount, payment_date, currency_code)
       VALUES ($1, $2, $3, $4, 100, '2026-01-15', 'DOP')`,
      [payment, org, customer, bankA],
    );
    await query(
      `INSERT INTO payment_batches (id, organization_id, number, bank_account_id, payment_date)
       VALUES ($1, $2, 'PAY-2026-000001', $3, '2026-01-16')`,
      [batch, org, bankA],
    );

    // ── A fiscal year with a proposed audit adjustment against it ─────────────
    await query(
      `INSERT INTO fiscal_years (id, organization_id, start_date, end_date)
       VALUES ($1, $2, '2026-01-01', '2026-12-31')`,
      [fiscalYear, org],
    );
    await query(
      `INSERT INTO proposed_audit_adjustments (id, organization_id, fiscal_year_id, journal_id, date, description, lines)
       VALUES ($1, $2, $3, $4, '2026-06-30', 'Ajuste de auditoría', '[]'::jsonb)`,
      [adjustment, org, fiscalYear, journal],
    );

    // ── A posted entry with its ledger valuation ──────────────────────────────
    // The ledger is reached twice by the cascade — directly and through the entry's lines — which
    // is exactly the shape that made a RESTRICT or immediate NO ACTION edge fail (QA C-03).
    const [ledger, entry, entryLine, supplier, order, orderLine, receipt, category, department] = (
      await dataSource.query<{ id: string }[]>(`SELECT gen_random_uuid() AS id FROM generate_series(1, 9)`)
    ).map((row) => row.id);
    await query(
      `INSERT INTO ledgers (id, organization_id, name, currency) VALUES ($1, $2, 'Libro principal', 'DOP')`,
      [ledger, org],
    );
    await query(
      `INSERT INTO journal_entries (id, organization_id, ledger_id, journal_id, date, description)
       VALUES ($1, $2, $3, $4, '2026-01-31', 'Asiento')`,
      [entry, org, ledger, journal],
    );
    // Balanced, or the ledger's own deferred balance check refuses it at commit.
    const entryCreditLine = (await dataSource.query<{ id: string }[]>(`SELECT gen_random_uuid() AS id`))[0].id;
    for (const [id, debit, credit] of [[entryLine, 100, 0], [entryCreditLine, 0, 100]] as const) {
      await query(
        `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit) VALUES ($1, $2, $3, $4, $5)`,
        [id, entry, glAccount, debit, credit],
      );
      await query(
        `INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit)
         VALUES ($1, $2, $3, $4)`,
        [id, ledger, debit, credit],
      );
    }

    // ── Purchasing, a goods receipt and the stock it moved (QA C-07) ──────────
    await query(`INSERT INTO product_categories (id, organization_id, name) VALUES ($1, $2, 'Mercancía')`, [
      category,
      org,
    ]);
    await query(`UPDATE products SET category_id = $1 WHERE id = $2`, [category, product]);
    await query(`INSERT INTO suppliers (id, organization_id, name) VALUES ($1, $2, 'Proveedor')`, [supplier, org]);
    await query(
      `INSERT INTO purchase_orders (id, organization_id, supplier_id, number, order_date, currency_code)
       VALUES ($1, $2, $3, $4, '2026-01-03', 'DOP')`,
      [order, org, supplier, `OC-${order.slice(0, 8)}`],
    );
    await query(
      `INSERT INTO purchase_order_lines (id, organization_id, order_id, product_id, description, quantity, received_quantity)
       VALUES ($1, $2, $3, $4, 'Producto', 5, 5)`,
      [orderLine, org, order, product],
    );
    await query(`INSERT INTO purchase_order_receipts (id, organization_id, number, order_id) VALUES ($1, $2, 'GR-2026-000001', $3)`, [
      receipt,
      org,
      order,
    ]);
    const [warehouse] = (await query(
      `INSERT INTO warehouses (organization_id, name, "isActive", is_default) VALUES ($1, 'Principal', true, true) RETURNING id`,
      [org],
    )) as { id: string }[];
    await query(
      `INSERT INTO stock_movements (organization_id, product_id, warehouse_id, type, quantity, cost, reference, source_type, source_id)
       VALUES ($1, $2, $3, 'PURCHASE', 5, 40, 'OC', 'purchase_order_receipt', $4)`,
      [org, product, warehouse.id, receipt],
    );
    await query(
      `INSERT INTO stock_levels (organization_id, product_id, warehouse_id, quantity_on_hand) VALUES ($1, $2, $3, 5)`,
      [org, product, warehouse.id],
    );
    // A posted count: its line names the product by another path than the product's own cascade,
    // which is what made this delete fail before `TenantErasureOrderIndependent1790203720000` (F-32).
    const [stockCount] = (await query(
      `INSERT INTO inventory_adjustments (organization_id, number, date, warehouse_id, reason, status)
       VALUES ($1, 'AJ-2026-000001', '2026-03-31', $2, 'Conteo físico', 'POSTED') RETURNING id`,
      [org, warehouse.id],
    )) as { id: string }[];
    await query(`INSERT INTO inventory_adjustment_lines (adjustment_id, product_id, quantity_change) VALUES ($1, $2, -1)`, [
      stockCount.id,
      product,
    ]);
    await query(`INSERT INTO departments (id, organization_id, name) VALUES ($1, $2, 'Ventas')`, [department, org]);
    await query(
      `INSERT INTO employees (organization_id, first_name, last_name, email, department_id)
       VALUES ($1, 'Ana', 'Pérez', $2, $3)`,
      [org, `ana-${org}@ejemplo.test`, department],
    );

    return org;
  }

  /**
   * Runs the checks a COMMIT would run.
   *
   * The constraints that protect master data are DEFERRABLE INITIALLY DEFERRED, so they are
   * checked at commit — and these tests roll back instead, which would skip them entirely and let
   * a broken schema pass. Forcing them immediate inside the transaction runs every pending check.
   */
  async function asAtCommit(query: (sql: string) => Promise<unknown>): Promise<void> {
    await query(`SET CONSTRAINTS ALL IMMEDIATE`);
  }

  /**
   * The whole point.
   *
   * Wrapped in a transaction that rolls back, so the suite leaves the database exactly as it found
   * it while still exercising a real `DELETE` against real constraints.
   */
  it('removes a tenant that has traded, banked, invoiced, collected and been audited', async () => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const query = (sql: string, params?: unknown[]) => runner.query(sql, params as never[]);
      const org = await seedTenant(query);

      await expect(
        runner.query(`DELETE FROM organizations WHERE id = $1`, [org]),
      ).resolves.toBeDefined();
      await expect(asAtCommit((sql) => runner.query(sql))).resolves.toBeUndefined();

      const remaining = (await runner.query(
        `SELECT COUNT(*)::text AS count FROM organizations WHERE id = $1`,
        [org],
      )) as { count: string }[];
      expect(remaining[0].count).toBe('0');
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  /**
   * Guards the guard.
   *
   * If the seed silently stopped inserting — a renamed column, a new NOT NULL — the delete above
   * would pass by deleting an empty tenant, which proves nothing at all.
   */
  it('seeds every table the delete has to walk through', async () => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const query = (sql: string, params?: unknown[]) => runner.query(sql, params as never[]);
      const org = await seedTenant(query);

      for (const table of [
        'customers',
        'products',
        'accounts',
        'bank_accounts',
        'bank_transfers',
        'invoices',
        'customer_payments',
        'payment_batches',
        'fiscal_years',
        'proposed_audit_adjustments',
        'ledgers',
        'journal_entries',
        'suppliers',
        'purchase_orders',
        'purchase_order_receipts',
        'stock_movements',
        'stock_levels',
        'warehouses',
        'inventory_adjustments',
        'product_categories',
        'departments',
        'employees',
      ]) {
        const rows = (await runner.query(
          `SELECT COUNT(*)::text AS count FROM "${table}" WHERE organization_id = $1`,
          [org],
        )) as { count: string }[];
        expect({ table, count: rows[0].count }).not.toEqual({ table, count: '0' });
      }

      const lines = (await runner.query(
        `SELECT COUNT(*)::text AS count FROM invoice_line_item l
         JOIN invoices i ON i.id = l."invoiceId" WHERE i.organization_id = $1`,
        [org],
      )) as { count: string }[];
      expect(lines[0].count).toBe('2');

      const counted = (await runner.query(
        `SELECT COUNT(*)::text AS count FROM inventory_adjustment_lines l
         JOIN inventory_adjustments a ON a.id = l.adjustment_id WHERE a.organization_id = $1`,
        [org],
      )) as { count: string }[];
      expect(counted[0].count).toBe('1');
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  /**
   * And the other half of the contract: what a document names cannot be deleted on its own.
   *
   * Invoicing a customer, selling a product, ordering from a supplier, posting to a ledger: each of
   * these makes the master record part of the books. The services refuse first and say what is in
   * the way (QA C-03); this proves the database refuses too, for any code path that forgets.
   */
  it.each([
    ['a customer that has been invoiced', 'customers'],
    ['a product that has been sold, ordered and received', 'products'],
    ['a supplier that has been ordered from', 'suppliers'],
    ['a ledger that has been posted to', 'ledgers'],
    ['a department that has employees', 'departments'],
  ])('refuses to delete %s', async (_label, table) => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const query = (sql: string, params?: unknown[]) => runner.query(sql, params as never[]);
      const org = await seedTenant(query);

      await runner.query(`DELETE FROM "${table}" WHERE organization_id = $1`, [org]);
      const refused = await asAtCommit((sql) => runner.query(sql)).catch((error: unknown) => error);
      expect(refused).toMatchObject({ code: '23503' });
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  /**
   * Keeps the erasure complete as the schema grows.
   *
   * Forty-three tables used to carry an `organization_id` nothing enforced — employees, payslips,
   * leads, cases — so deleting a tenant left their rows behind, owned by nobody and visible to no
   * policy (TenantErasureCompleteness1789008100000). A new table that forgets the constraint fails
   * here, naming itself, instead of silently becoming the next place erased data survives.
   */
  it('every tenant table is owned by its tenant', async () => {
    // Platform events have no tenant; what an erasure does to the audit trail is a retention
    // policy of its own, not a cascade. A user is an identity that can belong to several tenants:
    // their default tenant going away clears the pointer (SET NULL); membership is what cascades.
    // A legal acceptance is that person's consent to the terms, kept as evidence after the company
    // that gave it context is gone (SET NULL; `tenant-table-classification.ts`).
    // The row trail has no foreign key at all: it outlives the rows it records, and an erasure is
    // an event in it (ADR-0044), not a cascade. What an erasure leaves in it is proven by
    // row-change-audit.integration.spec.ts («records an erasure once, and copies none of the erased
    // company's rows»).
    // Every schema the application declares, not only `public`: a company's table elsewhere is erased
    // with its company too, or it is the next place erased data survives.
    const exempt = ['audit_logs', 'audit.row_changes', 'users', 'legal_acceptances'];
    const unowned = (await dataSource.query(
      `SELECT CASE WHEN c.table_schema = 'public' THEN c.table_name ELSE c.table_schema || '.' || c.table_name END AS table
         FROM information_schema.columns c
         JOIN information_schema.tables t
           ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.table_schema = ANY ($1::text[])
          AND c.column_name = 'organization_id'
          AND NOT EXISTS (
                SELECT 1
                  FROM pg_constraint k
                  JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
                 WHERE k.contype = 'f'
                   AND k.conrelid = to_regclass(quote_ident(c.table_schema) || '.' || quote_ident(c.table_name))
                   AND k.confrelid = 'public.organizations'::regclass
                   AND a.attname = 'organization_id'
                   AND k.confdeltype = 'c'
              )
        ORDER BY 1`,
      [APPLICATION_SCHEMAS],
    )) as { table: string }[];
    expect(unowned.map((row) => row.table).filter((table) => !exempt.includes(table))).toEqual([]);
    // And every exemption is still a table here: one that went away would hide the next one by its name.
    expect(unowned.map((row) => row.table).filter((table) => exempt.includes(table)).sort()).toEqual([...exempt].sort());
  });

  /**
   * Keeps the company's delete independent of the order PostgreSQL cascades in (F-32).
   *
   * The delete reaches every table of the company by its cascades at once, each a statement of its
   * own, in an order that is not ours. A reference between two of those tables that is checked at
   * once fails whenever the row it names goes first: 94 of them did, added after the rule was set
   * (`TenantErasureOrderIndependent1790203720000`), and a company that had posted one inventory
   * adjustment could not be deleted. Checked at commit, the reference still refuses the row deleted
   * on its own (`refuses to delete …` above), and lets the company go. A new reference that forgets
   * fails here, naming itself.
   *
   * A table's reference to itself is checked when the cascade statement that removes both rows
   * ends, unless it is RESTRICT, which checks at once.
   */
  it("a company's delete does not depend on the order PostgreSQL cascades in", async () => {
    const immediate = (await dataSource.query(
      `WITH RECURSIVE erased(rel) AS (
         SELECT conrelid FROM pg_constraint
          WHERE contype = 'f' AND confrelid = 'public.organizations'::regclass AND confdeltype = 'c'
         UNION
         SELECT k.conrelid FROM pg_constraint k JOIN erased e ON k.confrelid = e.rel
          WHERE k.contype = 'f' AND k.confdeltype = 'c'
       )
       SELECT k.conname || ' (' || k.conrelid::regclass::text || ' → ' || k.confrelid::regclass::text || ')' AS reference
         FROM pg_constraint k
        WHERE k.contype = 'f'
          AND k.conrelid IN (SELECT rel FROM erased)
          AND k.confrelid IN (SELECT rel FROM erased)
          AND k.confdeltype IN ('a', 'r')
          AND NOT (k.condeferrable AND k.condeferred)
          AND NOT (k.conrelid = k.confrelid AND k.confdeltype = 'a')
        ORDER BY 1`,
    )) as { reference: string }[];
    expect(immediate.map((row) => row.reference)).toEqual([]);
  });
});
