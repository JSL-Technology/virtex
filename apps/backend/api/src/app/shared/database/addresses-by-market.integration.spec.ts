import { QueryRunner } from 'typeorm';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import {
  ADDRESS_PARTS,
  allMarkets,
  type MarketDefinition,
} from '../../markets';
import {
  AddressColumns,
  CUSTOMER_ADDRESS,
  INVOICE_BUYER_ADDRESS,
  ORGANIZATION_ADDRESS,
} from './address-checks';

/**
 * Every stored address holds, in PostgreSQL, to exactly what its country's market declares
 * (F-53a): a part of the street line only where the market states it apart, a locality's code only
 * where the market has a catalogue — in its shape and within the address's division — and a
 * division one of the market's codes. The constraints in force are the migration's literals of its
 * day (`AddressesStateTheirParts1790204500000`); this is what makes a market that changes its model
 * a new migration rather than a silent difference, as TypeORM compares a CHECK by its name alone.
 *
 * Each probe is an UPDATE of a row of the market's own, in a savepoint that is rolled back: what
 * answers is the constraint, and nothing is left behind.
 */
// AUDIT-005: administrator by design — the probe writes each table directly, below the services, to ask the constraints alone.
describeWithDb('addresses by market', () => {
  jest.setTimeout(300_000);

  let db: AppRoleHarness;
  const companies = new Map<string, string>();
  const customers = new Map<string, string>();
  const invoices = new Map<string, string>();

  interface AddressTable {
    name: string;
    columns: AddressColumns;
    constraints: readonly string[];
    rowOf: (market: string) => string;
  }
  const TABLES: readonly AddressTable[] = [
    {
      name: 'organizations',
      columns: ORGANIZATION_ADDRESS,
      constraints: [
        'CHK_organizations_address_market',
        'CHK_organizations_division_coded',
      ],
      rowOf: (market) => companies.get(market)!,
    },
    {
      name: 'customers',
      columns: CUSTOMER_ADDRESS,
      constraints: [
        'CHK_customers_address_market',
        'CHK_customers_division_coded',
      ],
      rowOf: (market) => customers.get(market)!,
    },
    {
      name: 'invoices',
      columns: INVOICE_BUYER_ADDRESS,
      constraints: [
        'CHK_invoices_customer_address_market',
        'CHK_invoices_customer_division_coded',
      ],
      rowOf: (market) => invoices.get(market)!,
    },
  ];

  beforeAll(async () => {
    db = await openAppRoleHarness();
    for (const market of allMarkets()) {
      const company = await createTestOrganization(
        db.admin,
        `QA-f53a dirección ${market.code}`,
        { country: market.code },
      );
      companies.set(market.code, company);
      const [{ id: customer }] = await db.admin.query(
        `INSERT INTO customers (organization_id, "companyName", country) VALUES ($1, 'QA-f53a cliente', $2) RETURNING id`,
        [company, market.code],
      );
      customers.set(market.code, customer);
      const [{ id: invoice }] = await db.admin.query(
        `INSERT INTO invoices (organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate",
           subtotal, tax, total, balance, status, currency_code, total_in_base_currency, version, customer_id, customer_country)
         VALUES ($1, $2, 'QA-f53a cliente', '2027-01-02', '2027-01-02', 0, 0, 0, 0, 'Draft', 'USD', 0, 1, $3, $4) RETURNING id`,
        [company, `QA-F53A-${market.code}`, customer, market.code],
      );
      invoices.set(market.code, invoice);
    }
  });

  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, ...companies.values());
    await db?.close();
  });

  /** Null where the row took the values, or the constraint that refused them. */
  const probe = async (
    runner: QueryRunner,
    table: AddressTable,
    market: string,
    values: Record<string, unknown>,
  ) => {
    const columns = Object.keys(values);
    await runner.query('SAVEPOINT probe');
    const refusal = await runner
      .query(
        `UPDATE "${table.name}" SET ${columns.map((column, i) => `${column} = $${i + 2}`).join(', ')} WHERE id = $1`,
        [table.rowOf(market), ...Object.values(values)],
      )
      .then(
        () => null,
        (error: {
          driverError?: {
            code?: string;
            constraint?: string;
            message?: string;
          };
        }) => error.driverError ?? {},
      );
    await runner.query('ROLLBACK TO SAVEPOINT probe');
    if (
      refusal &&
      (refusal.code !== '23514' ||
        !table.constraints.includes(refusal.constraint ?? ''))
    ) {
      throw new Error(
        `${table.name} ${market} ${JSON.stringify(values)}: refused by something else: ${JSON.stringify(refusal)}`,
      );
    }
    return refusal?.constraint ?? null;
  };

  /** Runs each probe in one transaction of the administrator's, rolled back, and lists what disagrees. */
  const disagreementsOf = async (
    check: (
      runner: QueryRunner,
      disagree: (what: string) => void,
    ) => Promise<void>,
  ): Promise<string[]> => {
    const runner = db.admin.createQueryRunner();
    const disagreements: string[] = [];
    await runner.startTransaction();
    try {
      await check(runner, (what) => disagreements.push(what));
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
    return disagreements;
  };

  /** A division the market codes, or none where it codes none. */
  const someDivision = (market: MarketDefinition): string | null =>
    market.profile.address.divisions?.[0]?.code ?? null;

  it('keeps each part of the street line only where its market states it apart', async () => {
    const disagreements = await disagreementsOf(async (runner, disagree) => {
      for (const market of allMarkets()) {
        for (const table of TABLES) {
          for (const part of ADDRESS_PARTS) {
            const declared = market.profile.address.parts?.[part] !== undefined;
            const refused = await probe(runner, table, market.code, {
              [table.columns.parts[part]]: 'x',
            });
            if (declared !== (refused === null))
              disagree(
                `${table.name} ${market.code} ${part}: declared ${declared}, stored ${refused === null}`,
              );
          }
        }
      }
    });
    expect(disagreements).toEqual([]);
  });

  it('holds the division to the market’s codes, every one of them, and nothing else', async () => {
    const disagreements = await disagreementsOf(async (runner, disagree) => {
      for (const market of allMarkets()) {
        const divisions = market.profile.address.divisions ?? [];
        for (const table of TABLES) {
          for (const { code } of divisions) {
            if (
              (await probe(runner, table, market.code, {
                [table.columns.state]: code,
              })) !== null
            ) {
              disagree(
                `${table.name} ${market.code}: refused its division ${code}`,
              );
            }
          }
          // A name is not a code, nor a code in other letters.
          for (const value of [
            'Nowhere',
            divisions[0]?.code.toLowerCase(),
          ].filter(
            (v): v is string => !!v && !divisions.some((d) => d.code === v),
          )) {
            if (
              (await probe(runner, table, market.code, {
                [table.columns.state]: value,
              })) === null
            ) {
              disagree(
                `${table.name} ${market.code}: stored «${value}» as a division`,
              );
            }
          }
        }
      }
    });
    expect(disagreements).toEqual([]);
  });

  it('keeps a locality’s code only where the market has a catalogue, in its shape and within the division', async () => {
    const disagreements = await disagreementsOf(async (runner, disagree) => {
      for (const market of allMarkets()) {
        const catalogue = market.profile.address.locality?.catalogue;
        for (const table of TABLES) {
          const { state, localityCode } = table.columns;
          if (!catalogue) {
            // Any code, with any of the market's divisions: the market names its localities as text.
            const refused = await probe(runner, table, market.code, {
              [state]: someDivision(market),
              [localityCode]: '3550308',
            });
            if (refused === null)
              disagree(
                `${table.name} ${market.code}: stored a locality code with no catalogue`,
              );
            continue;
          }
          for (const [prefix, division] of Object.entries(
            catalogue.divisionByPrefix,
          )) {
            const [first] = catalogue.of(division);
            if (!first || !first.code.startsWith(prefix)) {
              disagree(
                `${market.code}: the catalogue's division ${division} has no locality by the prefix ${prefix}`,
              );
              continue;
            }
            if (
              (await probe(runner, table, market.code, {
                [state]: division,
                [localityCode]: first.code,
              })) !== null
            ) {
              disagree(
                `${table.name} ${market.code}: refused ${first.code} in ${division}`,
              );
            }
            const elsewhere = Object.values(catalogue.divisionByPrefix).find(
              (other) => other !== division,
            )!;
            if (
              (await probe(runner, table, market.code, {
                [state]: elsewhere,
                [localityCode]: first.code,
              })) === null
            ) {
              disagree(
                `${table.name} ${market.code}: stored ${first.code} in ${elsewhere}`,
              );
            }
          }
          const [sample] = catalogue.of(
            Object.values(catalogue.divisionByPrefix)[0],
          );
          for (const [why, values] of [
            [
              'a code out of its shape',
              {
                [state]: sample.division,
                [localityCode]: sample.code.slice(1),
              },
            ],
            [
              'a code with no division',
              { [state]: null, [localityCode]: sample.code },
            ],
            [
              'a prefix the catalogue does not have',
              { [state]: null, [localityCode]: '9999999' },
            ],
          ] as const) {
            if ((await probe(runner, table, market.code, values)) === null)
              disagree(`${table.name} ${market.code}: stored ${why}`);
          }
        }
      }
    });
    expect(disagreements).toEqual([]);
  });

  it('leaves the address of a country the product is not sold in as text, with no parts', async () => {
    const market = allMarkets()[0].code;
    const disagreements = await disagreementsOf(async (runner, disagree) => {
      for (const table of TABLES.filter(
        ({ name }) => name !== 'organizations',
      )) {
        const { country, state, parts, localityCode } = table.columns;
        if (
          (await probe(runner, table, market, {
            [country]: 'ES',
            [state]: 'Madrid',
          })) !== null
        )
          disagree(`${table.name}: refused a Spanish division as text`);
        if (
          (await probe(runner, table, market, {
            [country]: 'ES',
            [parts.district]: 'Centro',
          })) === null
        )
          disagree(`${table.name}: stored a part for Spain`);
        if (
          (await probe(runner, table, market, {
            [country]: 'ES',
            [localityCode]: '28079',
          })) === null
        )
          disagree(`${table.name}: stored a locality code for Spain`);
        // A part with no country is a part of no market.
        if (
          (await probe(runner, table, market, {
            [country]: null,
            [parts.number]: '1',
          })) === null
        )
          disagree(`${table.name}: stored a part with no country`);
      }
    });
    expect(disagreements).toEqual([]);
  });

  it('stores a customer’s country only as a two-letter code', async () => {
    const [market] = allMarkets();
    const runner = db.admin.createQueryRunner();
    await runner.startTransaction();
    try {
      const refusalOf = async (country: string) => {
        await runner.query('SAVEPOINT probe');
        const refusal = await runner
          .query(`UPDATE customers SET country = $2 WHERE id = $1`, [
            customers.get(market.code),
            country,
          ])
          .then(
            () => null,
            (error: { driverError?: { code?: string; constraint?: string } }) =>
              `${error.driverError?.code}: ${error.driverError?.constraint}`,
          );
        await runner.query('ROLLBACK TO SAVEPOINT probe');
        return refusal;
      };
      expect(await refusalOf('ES')).toBeNull();
      for (const country of ['Spain', 'es', 'ESP']) {
        expect(await refusalOf(country)).toBe(
          '23514: CHK_customers_country_iso',
        );
      }
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });
});
