import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import type { ChangeAuditPort, TransactionalChange } from '../contracts/audit/access-audit.contract';
import { type CompanyDataConsumer, CompanyDataRegistry } from '../contracts/published-data/company-data.contract';
import { PublishedDataRegistry } from '../contracts/published-data/published-data.contract';
import { PUBLISHED_DATA_IN_FORCE, PUBLISHED_DATA_NEEDS_ATTENTION, type PublishedDataNeedsAttentionEvent } from '../contracts/published-data/published-data.events';
import { type PublishedContent, type PublishedDatasetHandle, publishedDataset, type PublishedTable } from '../markets';
import type { ClusterGauges } from '../shared/observability/cluster-gauges';
import { CompanyDeliveryService } from './company-delivery.service';
import { PublishedDataConfirmation } from './entities/published-data-confirmation.entity';
import { PublishedDataDelivery } from './entities/published-data-delivery.entity';
import { PublishedDataRollout } from './entities/published-data-rollout.entity';
import { PublishedDataVersion } from './entities/published-data-version.entity';
import { PublishedDataWatch } from './entities/published-data-watch.entity';
import { PublishedDataCatalogue } from './published-data.catalogue';
import { PublishedDataMemory } from './published-data.memory';
import { PublishedDataOperations } from './published-data.operations';
import { PublishedDataStore } from './published-data.store';

jest.setTimeout(60_000);

const KEY = 'ZZ.BANKS';
const FACTS: PublishedTable = {
  name: 'facts',
  key: ['code', 'from'],
  minRows: 1,
  validity: { from: 'from', to: 'to', per: ['code'] },
  columns: [
    { name: 'code', type: 'text', required: true },
    { name: 'value', type: 'decimal', required: true, min: 0 },
    { name: 'from', type: 'date', required: true },
    { name: 'to', type: 'date', required: false },
  ],
};
const fact = (value: number, over: object = {}) => ({ code: 'QA', value, from: '2020-01-01', to: null, ...over });
const SOURCE = { title: 'QA-Gaceta', url: 'https://example.com/gaceta', legalBasis: 'QA-Resolución 1', publishedOn: '2026-12-01' };
const proposal = (...facts: object[]) => ({ content: { facts }, source: SOURCE, note: null });

describeWithDb('Published data', () => {
  let ds: DataSource;
  let dataset: PublishedDatasetHandle<number>;
  let operations: PublishedDataOperations;
  let deliveries: CompanyDeliveryService;
  let audited: TransactionalChange[];
  let matters: PublishedDataNeedsAttentionEvent[];
  let inForce: string[];
  let projected: string[];
  let measured: object;
  let failFor: string | null = null;
  let ana: string;
  let luis: string;
  let companies: string[];

  /** Copies the value into the delivery, and changes one row the first time it says something else. */
  const consumer: CompanyDataConsumer = {
    subject: 'banks',
    bringUpToDate: async (_manager: EntityManager, company) => {
      if (company.organizationId === failFor) throw new Error('QA-esta empresa falla');
      const [row] = company.content['facts'];
      return { given: { QA: { value: row['value'] } }, changed: company.given?.['QA']?.['value'] === row['value'] ? 0 : 1 };
    },
  };

  beforeAll(async () => {
    ds = await openTestDataSource();
    const people = await ds.query(
      `INSERT INTO users ("firstName", "lastName", email) VALUES ('QA-Ana', 'Uno', $1), ('QA-Luis', 'Dos', $2) RETURNING id`,
      [`qa-ana-${Date.now()}@example.com`, `qa-luis-${Date.now()}@example.com`],
    );
    [ana, luis] = people.map((person: { id: string }) => person.id);
    companies = [await createTestOrganization(ds, 'QA-published-1'), await createTestOrganization(ds, 'QA-published-2')];
    await ds.query(`UPDATE organizations SET country = 'ZZ' WHERE id = ANY ($1::uuid[])`, [companies]);
  });

  beforeEach(async () => {
    await clean();
    projected = [];
    audited = [];
    matters = [];
    inForce = [];
    failFor = null;
    dataset = publishedDataset({
      key: KEY,
      country: 'ZZ',
      subject: 'banks',
      authority: 'QA-Autoridad',
      tables: [FACTS],
      factory: { content: { facts: [fact(1)] }, source: { title: 'QA', url: null, legalBasis: null, publishedOn: null } },
      read: (content) => Number(content['facts'][0]['value']),
      coversUntil: () => null,
      confirmedUntil: '2026-01-31',
      warnDays: 30,
      watched: [],
    });
    const registry = new PublishedDataRegistry();
    registry.register({ dataset, project: async (_manager, versionId) => void projected.push(versionId) });
    const consumers = new CompanyDataRegistry();
    consumers.register(consumer);
    const events = new EventEmitter2();
    events.on(PUBLISHED_DATA_NEEDS_ATTENTION, (event) => matters.push(event));
    events.on(PUBLISHED_DATA_IN_FORCE, (event) => inForce.push(event.versionId));
    const audit = { recordChangesWithin: async (_m: EntityManager, changes: TransactionalChange[]) => void audited.push(...changes) } as unknown as ChangeAuditPort;
    const catalogue = new PublishedDataCatalogue(registry);
    const memory = new PublishedDataMemory(ds, catalogue);
    operations = new PublishedDataOperations(
      ds.getRepository(PublishedDataVersion), ds.getRepository(PublishedDataConfirmation), ds.getRepository(PublishedDataWatch),
      ds, catalogue, new PublishedDataStore(), memory, audit, events,
    );
    deliveries = new CompanyDeliveryService(ds, catalogue, consumers, operations, audit, { publish: async (_topic: string, readings: object) => void (measured = readings) } as unknown as ClusterGauges);
  });

  afterAll(async () => {
    await clean();
    await deleteTestOrganizations(ds, ...companies);
    await ds.query(`DELETE FROM users WHERE id = ANY ($1::uuid[])`, [[ana, luis]]);
    await ds.destroy();
  });

  const clean = async () => {
    await ds.query(`DELETE FROM published_data_confirmations WHERE dataset = $1`, [KEY]);
    await ds.query(`UPDATE published_data_versions SET based_on_id = NULL WHERE dataset = $1`, [KEY]);
    await ds.query(`DELETE FROM published_data_versions WHERE dataset = $1`, [KEY]);
    await ds.query(`DELETE FROM published_data_rollouts WHERE dataset = $1`, [KEY]);
    await ds.query(`DELETE FROM published_data_deliveries WHERE dataset = $1`, [KEY]);
  };
  const refusal = (messageKey: string) => expect.objectContaining({ messageKey });

  it('puts in force what one person proposes and another approves, and writes it where its owner reads it', async () => {
    const proposed = await operations.propose(KEY, proposal(fact(1, { to: '2027-12-31' }), fact(2, { from: '2028-01-01' })), ana);
    expect(proposed).toMatchObject({ status: 'PROPOSED', revision: 1, proposedByName: 'QA-Ana Uno', upToDate: true, issues: [] });
    expect(proposed.changes.map((change) => change.change)).toEqual(['changed', 'added']);
    // Closing a period that is still open does not touch what already happened.
    expect(proposed.changesInThePast).toBe(0);
    await expect(operations.approve(KEY, proposed.id, 'QA', ana)).rejects.toEqual(refusal('published_data.second_person_needed'));
    expect([projected, dataset.inForce.revision]).toEqual([[], 0]);

    const approved = await operations.approve(KEY, proposed.id, 'QA-visto', luis);
    expect(approved).toMatchObject({ status: 'ACTIVE', decidedByName: 'QA-Luis Dos', decisionReason: 'QA-visto' });
    expect([projected, inForce, dataset.inForce]).toEqual([[proposed.id], [proposed.id], { versionId: proposed.id, revision: 1 }]);
    expect(matters.map((event) => event.matter)).toEqual(['proposal', 'in_force']);
    expect(audited.map((change) => [change.action, change.userId])).toEqual([['CREATE', ana], ['UPDATE', luis]]);
  });

  it('says how many changes reach days that already passed', async () => {
    const proposed = await operations.propose(KEY, proposal(fact(3)), ana);
    expect(proposed.changesInThePast).toBe(1);
  });

  it('refuses a content with something wrong, one that changes nothing and the same one twice', async () => {
    await expect(operations.propose(KEY, proposal(fact(-1)), ana)).rejects.toEqual(refusal('published_data.content_not_valid'));
    await expect(operations.propose(KEY, proposal(fact(1)), ana)).rejects.toEqual(refusal('published_data.changes_nothing'));
    await operations.propose(KEY, proposal(fact(5)), ana);
    await expect(operations.propose(KEY, proposal(fact(5)), luis)).rejects.toEqual(refusal('published_data.already_waiting'));
    const checked = await operations.check(KEY, { facts: [fact(-1)] });
    expect(checked.issues.map((issue) => issue.key)).toEqual(['published_data.issue.below_minimum']);
  });

  it('does not let a proposal undo one that took force meanwhile', async () => {
    const first = await operations.propose(KEY, proposal(fact(5)), ana);
    const second = await operations.propose(KEY, proposal(fact(6)), ana);
    await operations.approve(KEY, first.id, 'QA', luis);
    expect((await operations.version(KEY, second.id)).upToDate).toBe(false);
    await expect(operations.approve(KEY, second.id, 'QA', luis)).rejects.toEqual(refusal('published_data.another_took_force'));
    expect(dataset.current).toBe(5);
  });

  it('keeps a draft of the machine as nobody’s proposal until a person takes it', async () => {
    const id = await operations.draft(KEY, { ...proposal(fact(7)), evidence: [{ table: 'facts', row: 1, quote: 'QA siete' }] as never });
    expect(await operations.draft(KEY, { ...proposal(fact(7)), evidence: [] })).toBeNull();
    await expect(operations.approve(KEY, id as string, 'QA', luis)).rejects.toEqual(refusal('published_data.not_in_that_state'));
    await operations.adopt(KEY, id as string, 'QA-comprobado', luis);
    await expect(operations.approve(KEY, id as string, 'QA', luis)).rejects.toEqual(refusal('published_data.second_person_needed'));
    expect(await operations.approve(KEY, id as string, 'QA', ana)).toMatchObject({ status: 'ACTIVE', origin: 'MACHINE' });
  });

  it('lets a proposal be rejected or withdrawn with its reason, once', async () => {
    const rejected = await operations.propose(KEY, proposal(fact(8)), ana);
    expect(await operations.reject(KEY, rejected.id, 'QA-otra cifra', luis)).toMatchObject({ status: 'REJECTED', decisionReason: 'QA-otra cifra' });
    await expect(operations.approve(KEY, rejected.id, 'QA', luis)).rejects.toEqual(refusal('published_data.not_in_that_state'));
    const withdrawn = await operations.propose(KEY, proposal(fact(8)), ana);
    expect(await operations.withdraw(KEY, withdrawn.id, 'QA-me equivoqué', ana)).toMatchObject({ status: 'WITHDRAWN' });
  });

  it('warns that nobody checked facts with no end for a year, until somebody does', async () => {
    const before = await operations.one(KEY);
    expect([before.coversUntil, before.validUntil, before.coverage]).toEqual([null, '2026-01-31', 'expired']);
    const until = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
    const after = await operations.confirm(KEY, { versionId: null, until, sourceUrl: SOURCE.url, note: 'QA-sigue igual' }, ana);
    expect(after).toMatchObject({ coverage: 'covered', validUntil: until, confirmation: { confirmedByName: 'QA-Ana Uno', note: 'QA-sigue igual' } });
    await expect(operations.confirm(KEY, { versionId: null, until: '2099-12-31', sourceUrl: null, note: 'QA' }, ana)).rejects.toEqual(refusal('published_data.confirmation_out_of_reach'));
  });

  it('is written by its functions and by nobody else, whatever the application does', async () => {
    const { id } = await operations.propose(KEY, proposal(fact(9)), ana);
    const runner = ds.createQueryRunner();
    await runner.connect();
    try {
      for (const statement of [
        `UPDATE published_data_versions SET status = 'ACTIVE' WHERE id = '${id}'`,
        `DELETE FROM published_data_versions WHERE id = '${id}'`,
        `INSERT INTO published_data_confirmations (dataset, until, note, confirmed_by) VALUES ('${KEY}', '2027-01-01', 'QA', '${ana}')`,
        `UPDATE statutory_tax_rates SET rate = 1`,
        `UPDATE payroll_statutory_contributions SET employee_rate = 1`,
      ]) {
        await runner.startTransaction();
        await runner.query(`SET LOCAL ROLE virtex_app`);
        await expect(runner.query(statement)).rejects.toThrow(/permission denied/);
        await runner.rollbackTransaction();
      }
    } finally {
      await runner.release();
    }
  });

  it('reaches every company of the country, says which are missing, and is not repeated', async () => {
    const [one, two] = companies;
    const rollout = () => ds.getRepository(PublishedDataRollout).findOneByOrFail({ dataset: KEY, revision: dataset.inForce.revision });
    const given = async (organizationId: string) => (await ds.getRepository(PublishedDataDelivery).findOneBy({ organizationId, dataset: KEY }))?.given;

    failFor = two;
    await deliveries.deliverPending();
    expect(await rollout()).toMatchObject({ companies: 2, changed: 1, failed: 1, attempts: 1, finishedAt: null });
    expect([await given(one), await given(two)]).toEqual([{ QA: { value: 1 } }, undefined]);
    // Not again until its time comes.
    await deliveries.deliverPending();
    expect(await rollout()).toMatchObject({ attempts: 1 });

    failFor = null;
    await ds.query(`UPDATE published_data_rollouts SET next_attempt_at = now() - interval '1 minute' WHERE dataset = $1`, [KEY]);
    await deliveries.deliverPending();
    expect(await rollout()).toMatchObject({ companies: 2, changed: 2, failed: 0, attempts: 2, finishedAt: expect.any(Date) });

    const { id } = await operations.propose(KEY, proposal(fact(2)), ana);
    await operations.approve(KEY, id, 'QA', luis);
    await deliveries.deliverPending();
    expect([await given(one), await given(two)]).toEqual([{ QA: { value: 2 } }, { QA: { value: 2 } }]);
    expect(audited.filter((change) => change.organizationId === one)).toHaveLength(2);
  });

  it('gives a new company what applies as soon as it is created', async () => {
    const [one] = companies;
    await deliveries.onOrganizationCreated({ organizationId: one, country: 'zz' });
    expect(await ds.getRepository(PublishedDataDelivery).findOneBy({ organizationId: one, dataset: KEY })).toMatchObject({ revision: 0, given: { QA: { value: 1 } } });
  });

  it('tells the team when a company stays behind after several attempts', async () => {
    failFor = companies[0];
    for (let attempt = 0; attempt < 3; attempt++) await deliveries.deliverAll();
    await deliveries.measure();
    expect(measured).toEqual({ published_data_companies_behind: [{ labels: { dataset: KEY }, value: 1 }] });
    expect(matters.map((event) => event.matter)).toEqual(['delivery_failed']);
  });

  it('answers with what was in force when a version cannot be read, and says it does', async () => {
    const { id } = await operations.propose(KEY, proposal(fact(4)), ana);
    await operations.approve(KEY, id, 'QA', luis);
    await ds.query(`UPDATE published_data_versions SET content = $2 WHERE id = $1`, [id, JSON.stringify({ facts: [] } satisfies PublishedContent)]);
    dataset.reset();
    const memory = new PublishedDataMemory(ds, { all: () => [{ dataset }], require: () => ({ dataset }) } as unknown as PublishedDataCatalogue);
    await memory.refresh();
    expect([dataset.current, dataset.inForce.revision]).toEqual([1, 0]);
  });
});
