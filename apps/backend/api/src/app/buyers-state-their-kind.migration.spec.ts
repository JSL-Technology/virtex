import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { BuyersStateTheirKind1790203780000 } from './database/migrations/1790203780000-BuyersStateTheirKind';

/**
 * A customer says whether it is a company or a natural person, and an invoice freezes it with the
 * rest of its buyer (BuyersStateTheirKind1790203780000, L-8b2).
 *
 * Runs on a database of its own, migrated to just before this migration: customers are written as
 * the table took them — a NIT with no kind, a classification no enum declares — and the migration
 * runs forward, back and forward again, each step in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('BuyersStateTheirKind migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let company: string;
  const migration = new BuyersStateTheirKind1790203780000();

  const failure = (error: { code?: string; constraint?: string }) =>
    `${error.code}: ${error.constraint ?? ''}`;
  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));

  let serial = 0;
  interface Party {
    taxId?: string | null;
    type?: string | null;
    country?: string | null;
    taxpayerType?: string | null;
    kind?: string | null;
    city?: string | null;
  }
  const insertCustomer = (party: Party, withKind: boolean) =>
    ds.query(
      withKind
        ? `INSERT INTO customers (organization_id, "companyName", email, "taxId", identity_document_type_code, identity_document_country,
                                  taxpayer_type, city, "stateOrProvince", "postalCode", taxpayer_kind)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Distrito', '10101', $9) RETURNING id`
        : `INSERT INTO customers (organization_id, "companyName", email, "taxId", identity_document_type_code, identity_document_country,
                                  taxpayer_type, city, "stateOrProvince", "postalCode")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Distrito', '10101') RETURNING id`,
      [
        company,
        `Cliente ${++serial}`,
        `c${serial}@example.test`,
        party.taxId ?? null,
        party.type ?? null,
        party.country ?? null,
        party.taxpayerType ?? null,
        party.city ?? 'Santo Domingo',
        ...(withKind ? [party.kind ?? null] : []),
      ],
    );
  const customer = async (party: Party, withKind = false): Promise<string> =>
    (await insertCustomer(party, withKind))[0].id;
  const customerOutcome = (party: Party) =>
    insertCustomer(party, true).then(() => 'accepted', failure);
  const invoice = (customerId: string, buyer: Party, withKind: boolean) =>
    ds.query(
      `INSERT INTO invoices (organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             currency_code, total_in_base_currency, version, customer_id,
                             customer_tax_id, customer_tax_id_type, customer_tax_id_country${withKind ? ', customer_taxpayer_kind' : ''})
       VALUES ($1, $2, 'Comprador', '2026-12-01', '2026-12-31', 100, 18, 118, 'DOP', 118, 1, $3, $4, $5, $6${withKind ? ', $7' : ''})
       RETURNING id`,
      [
        company,
        `FAC-${String(++serial).padStart(4, '0')}`,
        customerId,
        buyer.taxId ?? null,
        buyer.type ?? null,
        buyer.country ?? null,
        ...(withKind ? [buyer.kind ?? null] : []),
      ],
    );
  const invoiceOutcome = (customerId: string, buyer: Party) =>
    invoice(customerId, buyer, true).then(() => 'accepted', failure);
  const wipe = async () => {
    await ds.query(`DELETE FROM invoices WHERE organization_id = $1`, [
      company,
    ]);
    await ds.query(`DELETE FROM customers WHERE organization_id = $1`, [
      company,
    ]);
  };

  beforeAll(async () => {
    probe = await openMigrationProbe('buyers_state_their_kind', migration);
    ds = probe.dataSource;
    company = await createTestOrganization(ds, 'QA-l8b2 kinds', {
      country: 'DO',
    });
  });
  afterAll(async () => probe?.drop());

  it('before it, a customer named by a NIT said nothing of its kind, and any classification was taken', async () => {
    await customer({ taxId: '9001234567', type: 'NIT', country: 'CO' });
    await customer({ taxpayerType: 'NOT_A_CLASSIFICATION' });
    const [{ columns }] = await ds.query(
      `SELECT count(*)::int AS columns FROM information_schema.columns
        WHERE (table_name = 'customers' AND column_name = 'taxpayer_kind')
           OR (table_name = 'invoices' AND column_name IN ('customer_taxpayer_kind', 'customer_city', 'customer_state_or_province', 'customer_postal_code'))`,
    );
    expect(columns).toBe(0);
  });

  it('stops on a classification no enum declares, names the customer, and changes nothing', async () => {
    const [{ id }] = await ds.query(
      `SELECT id FROM customers WHERE organization_id = $1 AND taxpayer_type = 'NOT_A_CLASSIFICATION'`,
      [company],
    );
    const refusal = await run('up').then(
      () => null,
      (error: Error) => error.message,
    );
    expect(refusal).toContain(
      '1 customer(s) carry a taxpayer type the product does not declare',
    );
    expect(refusal).toContain(`customers ${id} (NOT_A_CLASSIFICATION)`);
    await ds.query(`DELETE FROM customers WHERE id = $1`, [id]);
  });

  it('stops on each party named by a document issued to both kinds that nothing says the kind of, and names it', async () => {
    // A designated withholding agent may be a company or a natural person: it says neither.
    const agent = await customer({
      taxId: '8001234561',
      type: 'NIT',
      country: 'CO',
      taxpayerType: 'WITHHOLDING_AGENT',
    });
    const unclassified: Array<{ id: string }> = await ds.query(
      `SELECT id FROM customers WHERE organization_id = $1 AND identity_document_type_code = 'NIT' ORDER BY id`,
      [company],
    );
    const refusal = await run('up').then(
      () => null,
      (error: Error) => error.message,
    );
    expect(refusal).toContain(
      '2 record(s) name a party by a number without saying whether it is a company or a natural person',
    );
    for (const { id } of unclassified)
      expect(refusal).toContain(`customers ${id}`);
    expect(refusal).toContain(`customers ${agent}`);
    const [{ columns }] = await ds.query(
      `SELECT count(*)::int AS columns FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'taxpayer_kind'`,
    );
    expect(columns).toBe(0);
  });

  it('states the kind a document issued to one kind says, or the classification says, and freezes it and the address on the invoices', async () => {
    await wipe();
    const rnc = await customer({
      taxId: '131246796',
      type: 'RNC',
      country: 'DO',
      city: 'Santiago',
    });
    const cedula = await customer({
      taxId: '40212345678',
      type: 'CEDULA',
      country: 'DO',
    });
    const person = await customer({
      taxId: '9001234567',
      type: 'NIT',
      country: 'CO',
      taxpayerType: 'INDIVIDUAL',
    });
    const state = await customer({
      taxId: '8999990001',
      type: 'NIT',
      country: 'CO',
      taxpayerType: 'GOVERNMENT',
    });
    const walkIn = await customer({});
    await invoice(
      rnc,
      { taxId: '131246796', type: 'RNC', country: 'DO' },
      false,
    );
    // A document corrected to a passport is a person's, whatever the customer is.
    await invoice(
      rnc,
      { taxId: 'X1234567', type: 'PASSPORT', country: 'XX' },
      false,
    );
    await invoice(
      person,
      { taxId: '9001234567', type: 'NIT', country: 'CO' },
      false,
    );
    await invoice(walkIn, {}, false);

    await run('up');

    const kinds = await ds.query(
      `SELECT id, taxpayer_kind FROM customers WHERE organization_id = $1`,
      [company],
    );
    const kindOf = Object.fromEntries(
      kinds.map((row: { id: string; taxpayer_kind: string | null }) => [
        row.id,
        row.taxpayer_kind,
      ]),
    );
    expect(kindOf).toEqual({
      [rnc]: 'company',
      [cedula]: 'individual',
      [person]: 'individual',
      [state]: 'company',
      [walkIn]: null,
    });
    expect(
      await ds.query(
        `SELECT customer_tax_id_type AS document, customer_taxpayer_kind AS kind, customer_city AS city,
                customer_state_or_province AS state, customer_postal_code AS postal
           FROM invoices WHERE organization_id = $1 ORDER BY "invoiceNumber"`,
        [company],
      ),
    ).toEqual([
      {
        document: 'RNC',
        kind: 'company',
        city: 'Santiago',
        state: 'Distrito',
        postal: '10101',
      },
      {
        document: 'PASSPORT',
        kind: 'individual',
        city: 'Santiago',
        state: 'Distrito',
        postal: '10101',
      },
      {
        document: 'NIT',
        kind: 'individual',
        city: 'Santo Domingo',
        state: 'Distrito',
        postal: '10101',
      },
      {
        document: null,
        kind: null,
        city: 'Santo Domingo',
        state: 'Distrito',
        postal: '10101',
      },
    ]);
  });

  it('after it, a number states its kind, a one-kind document states it for the writer, and a contradiction is refused', async () => {
    const someone = await customer({}, true);
    const cases: Array<[string, Party, string, string]> = [
      [
        'a NIT with no kind',
        { taxId: '9009876543', type: 'NIT', country: 'CO' },
        '23514: CK_customers_taxpayer_kind',
        '23514: CK_invoices_customer_taxpayer_kind',
      ],
      [
        'a NIT of a company',
        { taxId: '9009876543', type: 'NIT', country: 'CO', kind: 'company' },
        'accepted',
        'accepted',
      ],
      [
        'an RNC with no kind',
        { taxId: '101234563', type: 'RNC', country: 'DO' },
        'accepted',
        'accepted',
      ],
      [
        'an RNC of a natural person',
        { taxId: '101234563', type: 'RNC', country: 'DO', kind: 'individual' },
        '23514: CK_customers_taxpayer_kind',
        '23514: CK_invoices_customer_taxpayer_kind',
      ],
      [
        'a passport of a company',
        { taxId: 'X1234567', type: 'PASSPORT', country: 'XX', kind: 'company' },
        '23514: CK_customers_taxpayer_kind',
        '23514: CK_invoices_customer_taxpayer_kind',
      ],
      [
        'a kind no one is',
        {
          taxId: '9009876543',
          type: 'NIT',
          country: 'CO',
          kind: 'partnership',
        },
        '23514: CK_customers_taxpayer_kind',
        '23514: CK_invoices_customer_taxpayer_kind',
      ],
      ['no number and no kind', {}, 'accepted', 'accepted'],
    ];
    const outcomes: Record<string, [string, string]> = {};
    const expected: Record<string, [string, string]> = {};
    for (const [label, party, onCustomer, onInvoice] of cases) {
      outcomes[label] = [
        await customerOutcome(party),
        await invoiceOutcome(someone, party),
      ];
      expected[label] = [onCustomer, onInvoice];
    }
    expect(outcomes).toEqual(expected);

    const [written] = await ds.query(
      `SELECT taxpayer_kind FROM customers WHERE organization_id = $1 AND "taxId" = '101234563'`,
      [company],
    );
    expect(written.taxpayer_kind).toBe('company');
    expect(
      await customerOutcome({
        taxId: '9005551234',
        type: 'NIT',
        country: 'CO',
        taxpayerType: 'INDIVIDUAL',
        kind: 'company',
      }),
    ).toBe('23514: CK_customers_taxpayer_kind_type');
    expect(
      await customerOutcome({ taxpayerType: 'NOT_A_CLASSIFICATION' }),
    ).toBe('23514: CK_customers_taxpayer_type');
  });

  it('goes back to the table as it was, and forward again', async () => {
    await wipe();
    await run('down');
    await customer({ taxId: '9001234567', type: 'NIT', country: 'CO' });
    await wipe();
    await run('up');
    expect(
      await customerOutcome({
        taxId: '9001234567',
        type: 'NIT',
        country: 'CO',
      }),
    ).toBe('23514: CK_customers_taxpayer_kind');
  });
});
