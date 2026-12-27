import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from '../common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from '../common/database/testing/migration-probe';
import { PartyIdentifiersStateTheirDocument1790203760000 } from '../database/migrations/1790203760000-PartyIdentifiersStateTheirDocument';

/**
 * A party's identifier says which document it is, and that document is the catalogue's
 * (PartyIdentifiersStateTheirDocument1790203760000, L-8a).
 *
 * Runs on a database of its own, migrated to just before this migration. Customers, suppliers and
 * employees are written there as the pair check allowed them: a number with no document, a document
 * with no number, a code no catalogue declares. Then the migration runs forward, back and forward
 * again, each step in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('PartyIdentifiersStateTheirDocument migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let company: string;
  const migration = new PartyIdentifiersStateTheirDocument1790203760000();
  /** The shape `CHK_employees_identity_document_sealed` admits; the check reads the envelope only. */
  const SEALED = `v1.${'A'.repeat(16)}.c2VhbGVk.${'B'.repeat(22)}`;

  const failure = (error: { code?: string; constraint?: string }) =>
    `${error.code}: ${error.constraint ?? ''}`;
  const outcome = (sql: string, values: unknown[]) =>
    ds.query(sql, values).then(() => 'accepted', failure);
  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));

  let serial = 0;
  const customer = (
    taxId: string | null,
    type: string | null,
    country: string | null,
  ) =>
    outcome(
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
  const supplier = (
    taxId: string | null,
    type: string | null,
    country: string | null,
  ) =>
    outcome(
      `INSERT INTO suppliers (organization_id, name, "taxId", identity_document_type_code, identity_document_country)
       VALUES ($1, $2, $3, $4, $5)`,
      [company, `Proveedor ${++serial}`, taxId, type, country],
    );
  const employee = (
    document: string | null,
    type: string | null,
    country: string | null,
  ) =>
    outcome(
      `INSERT INTO employees (organization_id, first_name, last_name, email, identity_document, identity_document_type_code, identity_document_country)
       VALUES ($1, 'Ana', 'Pérez', $2, $3, $4, $5)`,
      [company, `e${++serial}@example.test`, document, type, country],
    );

  beforeAll(async () => {
    probe = await openMigrationProbe(
      'party_identifiers_state_their_document',
      migration,
    );
    ds = probe.dataSource;
    company = await createTestOrganization(ds, 'QA-l8a parties', {
      country: 'DO',
    });
  });
  afterAll(async () => probe?.drop());

  it('before it, a number stood with no document, a document with no number, and a code nothing declares', async () => {
    expect(await customer('131246796', null, null)).toBe('accepted');
    expect(await customer(null, 'RNC', 'DO')).toBe('accepted');
    expect(await customer('131246796-0', 'NOT_A_DOCUMENT', 'DO')).toBe(
      'accepted',
    );
    expect(await supplier('401506254', null, null)).toBe('accepted');
    expect(await employee(SEALED, null, null)).toBe('accepted');
    await ds.query(
      `DELETE FROM customers WHERE organization_id = $1 AND identity_document_type_code = 'NOT_A_DOCUMENT'`,
      [company],
    );
  });

  it('stops on each row that holds half an identifier, names it, and changes nothing', async () => {
    const halves = await ds.query(
      `SELECT 'customers' AS t, id::text AS id FROM customers WHERE organization_id = $1 AND ("taxId" IS NULL) <> (identity_document_type_code IS NULL)
       UNION ALL SELECT 'suppliers', id::text FROM suppliers WHERE organization_id = $1 AND ("taxId" IS NULL) <> (identity_document_type_code IS NULL)
       UNION ALL SELECT 'employees', id::text FROM employees WHERE organization_id = $1 AND (identity_document IS NULL) <> (identity_document_type_code IS NULL)`,
      [company],
    );
    expect(halves).toHaveLength(4);
    const refusal = await run('up').then(
      () => null,
      (error: Error) => error.message,
    );
    expect(refusal).toContain('4 row(s) hold half an identifier');
    for (const { t, id } of halves as Array<{ t: string; id: string }>)
      expect(refusal).toContain(`${t} ${id}`);
    expect(refusal).toContain('(a number and no document)');
    expect(refusal).toContain('(a document and no number)');
    // Nothing moved: the pair check is still the one in force.
    expect(await customer('131246788', null, null)).toBe('accepted');
  });

  it('reads a blank number as no number', async () => {
    await ds.query(`DELETE FROM customers WHERE organization_id = $1`, [
      company,
    ]);
    await ds.query(`DELETE FROM suppliers WHERE organization_id = $1`, [
      company,
    ]);
    await ds.query(`DELETE FROM employees WHERE organization_id = $1`, [
      company,
    ]);
    expect(await customer('  ', null, null)).toBe('accepted');
    expect(await supplier('', null, null)).toBe('accepted');
    await run('up');
    expect(
      await ds.query(
        `SELECT (SELECT count(*)::int FROM customers WHERE organization_id = $1 AND "taxId" IS NULL) AS customers,
                (SELECT count(*)::int FROM suppliers WHERE organization_id = $1 AND "taxId" IS NULL) AS suppliers`,
        [company],
      ),
    ).toEqual([{ customers: 1, suppliers: 1 }]);
  });

  it("after it, a number goes with the document it is, a document with its number, and the document is the catalogue's", async () => {
    const outcomes: Record<string, string> = {};
    const expected: Record<string, string> = {};
    for (const [write, table, number] of [
      [customer, 'customers', '131246796'],
      [supplier, 'suppliers', '401506254'],
      [employee, 'employees', SEALED],
    ] as const) {
      const cases: Array<
        [string, string | null, string | null, string | null, string]
      > = [
        [
          'a number and no document',
          number,
          null,
          null,
          `23514: CK_${table}_identity_document`,
        ],
        [
          'a document and no number',
          null,
          'RNC',
          'DO',
          `23514: CK_${table}_identity_document`,
        ],
        [
          'a code and no country',
          number,
          'RNC',
          null,
          `23514: CK_${table}_identity_document`,
        ],
        [
          'a code no catalogue declares',
          number,
          'NOT_A_DOCUMENT',
          'DO',
          `23503: FK_${table}_identity_document_type`,
        ],
        // The Dominican code under another country is no document either: the key is the pair.
        [
          'a code its country does not issue',
          number,
          'RNC',
          'CO',
          `23503: FK_${table}_identity_document_type`,
        ],
      ];
      for (const [label, value, type, country, refusal] of cases) {
        outcomes[`${table}: ${label}`] = await write(value, type, country);
        expected[`${table}: ${label}`] = refusal;
      }
    }
    outcomes['customers: a blank number'] = await customer(' ', null, null);
    expected['customers: a blank number'] =
      '23514: CK_customers_identity_document';
    for (const [label, write] of [
      ['customers: an RNC', () => customer('131246796', 'RNC', 'DO')],
      ['customers: a passport', () => customer('X1234567', 'PASSPORT', 'XX')],
      ['customers: no number', () => customer(null, null, null)],
      ['suppliers: an RNC', () => supplier('401506254', 'RNC', 'DO')],
      ['employees: a cédula', () => employee(SEALED, 'CEDULA', 'DO')],
    ] as const) {
      outcomes[label] = await write();
      expected[label] = 'accepted';
    }
    expect(outcomes).toEqual(expected);
  });

  it('goes down to the pair checks, keeping every row, and up again', async () => {
    await run('down');
    expect(await customer('131246797', null, null)).toBe('accepted');
    await ds.query(
      `DELETE FROM customers WHERE organization_id = $1 AND "taxId" = '131246797'`,
      [company],
    );
    await run('up');
    expect(
      await ds.query(
        `SELECT conname FROM pg_constraint
          WHERE conrelid IN ('customers'::regclass, 'suppliers'::regclass, 'employees'::regclass)
            AND conname LIKE '%identity_document%' AND contype IN ('c', 'f') AND conname NOT LIKE '%sealed'
          ORDER BY conname`,
      ),
    ).toEqual(
      [
        'CK_customers_identity_document',
        'CK_employees_identity_document',
        'CK_suppliers_identity_document',
        'FK_customers_identity_document_type',
        'FK_employees_identity_document_type',
        'FK_suppliers_identity_document_type',
      ].map((conname) => ({ conname })),
    );
  });
});
