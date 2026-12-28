import { DataSource, QueryRunner } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openTestDataSource,
} from '../common/database/testing/integration-db';
import { AmountsOfAProcess1790340000000 } from './migrations/1790340000000-AmountsOfAProcess';

/**
 * A process that an invoice starts already said «total» is a number; now it says it is money, in the
 * invoice's currency (SD-06). What an author declared on their own is not guessed at, in either direction.
 */
describeWithDb('AmountsOfAProcess migration', () => {
  let ds: DataSource;
  let organizationId: string;
  const migration = new AmountsOfAProcess1790340000000();

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'QA- amounts of a process');
  });
  afterAll(() => dropTestOrganization(ds, organizationId));

  const define = async (trigger: object, graph: object): Promise<string> => {
    const [{ id }] = await ds.query(
      `INSERT INTO workflow_definitions (organization_id, key, name, trigger, graph)
       VALUES ($1, 'k-' || gen_random_uuid(), 'QA- proceso', $2, $3) RETURNING id`,
      [organizationId, JSON.stringify(trigger), JSON.stringify(graph)],
    );
    return id;
  };
  const graphOf = async (id: string) => (await ds.query(`SELECT graph FROM workflow_definitions WHERE id = $1`, [id]))[0].graph;
  const run = async (work: (runner: QueryRunner) => Promise<void>) => {
    const runner = ds.createQueryRunner();
    try {
      await work(runner);
    } finally {
      await runner.release();
    }
  };

  const NUMBER = { name: 'total', label: 'Total', type: 'number', required: true, min: 0 };
  const CODE = { name: 'currencyCode', type: 'string' };
  const DAYS = { name: 'totalDias', type: 'number' };

  it('declares as money what the event says is money, and leaves the rest as its author wrote it', async () => {
    const variables = [DAYS, NUMBER, CODE, { name: 'supplierName', type: 'string' }];
    const nodes = [{ id: 'start', type: 'start' }];
    const onBill = await define({ mode: 'event', event: 'vendor.bill.posted' }, { variables, nodes, edges: [] });
    const byHand = await define({ mode: 'manual' }, { variables: [NUMBER, CODE], nodes, edges: [] });
    const undeclared = await define({ mode: 'event', event: 'invoice.issued' }, { nodes, edges: [] });

    // Twice: it is run again on whatever the previous version writes while both are live.
    await run((runner) => migration.up(runner));
    await run((runner) => migration.up(runner));

    expect(await graphOf(onBill)).toEqual({
      variables: [
        DAYS,
        { ...NUMBER, type: 'amount', currencyVariable: 'currencyCode' },
        { ...CODE, type: 'currency' },
        { name: 'supplierName', type: 'string' },
      ],
      nodes,
      edges: [],
    });
    expect((await graphOf(byHand)).variables).toEqual([NUMBER, CODE]);
    expect(await graphOf(undeclared)).toEqual({ nodes, edges: [] });
  });

  it('goes back to what the previous version knows, in the process and in what its steps ask for', async () => {
    const money = { name: 'costo', type: 'amount', currencyVariable: 'moneda', decisionAmount: true };
    const currency = { name: 'moneda', type: 'currency' };
    const nodes = [
      { id: 'start', type: 'start' },
      { id: 'ask', type: 'task', config: { outcomes: ['done'], form: [money, DAYS] } },
      { id: 'plain', type: 'task', config: { outcomes: ['done'] } },
    ];
    const id = await define({ mode: 'manual' }, { variables: [money, currency], nodes, edges: [] });

    await run((runner) => migration.down(runner));

    const graph = await graphOf(id);
    expect(graph.variables).toEqual([{ name: 'costo', type: 'number' }, { name: 'moneda', type: 'string' }]);
    expect(graph.nodes).toEqual([
      nodes[0],
      { id: 'ask', type: 'task', config: { outcomes: ['done'], form: [{ name: 'costo', type: 'number' }, DAYS] } },
      nodes[2],
    ]);
  });
});
