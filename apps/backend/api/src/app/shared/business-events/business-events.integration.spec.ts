import { DataSource } from 'typeorm';
import { createTestOrganization, describeWithDb, dropTestOrganization, newId, openTestDataSource } from '../../common/database/testing/integration-db';
import { BusinessEventConsumerRegistry } from '../../contracts/business-events/business-event-consumer.registry';
import { BUSINESS_EVENTS } from '../../contracts/business-events/business-events.contract';
import { patchDataAccessForTenancy } from '../tenancy/tenant-repository.patch';
import { BusinessEventRelayService } from './business-event-relay.service';
import { OutboxBusinessEvents } from './outbox-business-events';

const EVENT = BUSINESS_EVENTS.JOURNAL_ENTRY_POSTED;

/**
 * An event is written with the fact it announces and delivered after it, however the process ends
 * (audit 2026-12-21, C-41; ADR-0009).
 */
describeWithDb('business events survive the process that published them', () => {
  let ds: DataSource;
  let organizationId: string;

  beforeAll(async () => {
    patchDataAccessForTenancy(); // as `TenancyModule` does: a job runs on one connection
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'bandeja');
  });
  afterEach(() => ds.query(`DELETE FROM business_event_messages WHERE organization_id = $1`, [organizationId]));
  afterAll(() => dropTestOrganization(ds, organizationId));

  /** A process with its consumers. `wake` never comes: what the sweep finds is all there is. */
  const processWith = (...consumers: Array<{ name: string; reactions: Record<string, () => Promise<unknown>> }>) => {
    const registry = new BusinessEventConsumerRegistry();
    for (const { name, reactions } of consumers) {
      registry.register({
        name,
        events: [EVENT],
        handle: async (_event, once) => {
          for (const [key, react] of Object.entries(reactions)) await once(key, react);
        },
      });
    }
    const relay = new BusinessEventRelayService(ds, registry);
    const events = new OutboxBusinessEvents({ runAfterCommit: async () => undefined } as never, relay);
    return { relay, events };
  };
  const publish = (events: OutboxBusinessEvents, entryId: string, number: string) =>
    ds.transaction((manager) => events.publish(manager, EVENT, { type: 'JOURNAL_ENTRY', id: entryId }, { organizationId, number }));
  const messages = () =>
    ds.query(`SELECT delivered_at, abandoned_at, attempts, last_error FROM business_event_messages WHERE organization_id = $1 ORDER BY sequence`, [organizationId]);
  /** Time passes: what was put off for later is due. */
  const later = () => ds.query(`UPDATE business_event_messages SET next_attempt_at = now() WHERE organization_id = $1`, [organizationId]);

  it('publishes nothing of a fact that was rolled back', async () => {
    const { events } = processWith();
    await expect(
      ds.transaction(async (manager) => {
        await events.publish(manager, EVENT, { type: 'JOURNAL_ENTRY', id: await newId(ds) }, { organizationId });
        throw new Error('the posting failed');
      }),
    ).rejects.toThrow('the posting failed');
    expect(await messages()).toEqual([]);
  });

  it('delivers what a process that stopped right after the commit left behind, and only once', async () => {
    await publish(processWith().events, await newId(ds), 'A');

    const react = jest.fn(async () => undefined);
    const { relay } = processWith({ name: 'flujos', reactions: { proceso: react } });
    expect(await relay.deliverPending(organizationId)).toBe(1);
    expect(await relay.deliverPending(organizationId)).toBe(0);
    expect(react).toHaveBeenCalledTimes(1);
    expect(await messages()).toMatchObject([{ attempts: 1, delivered_at: expect.any(Date) }]);
  });

  it('retries only the reaction that failed, never the one that had already happened', async () => {
    const done = jest.fn(async () => undefined);
    const flaky = jest.fn(async () => undefined).mockRejectedValueOnce(new Error('sin conexión'));
    const { relay, events } = processWith({ name: 'flujos', reactions: { uno: done, dos: flaky } });
    await publish(events, await newId(ds), 'B');

    expect(await relay.deliverPending(organizationId)).toBe(0);
    expect(await messages()).toMatchObject([{ attempts: 1, delivered_at: null, last_error: expect.stringContaining('sin conexión') }]);
    expect(await relay.deliverPending(organizationId)).toBe(0); // not yet: it waits
    await later();
    expect(await relay.deliverPending(organizationId)).toBe(1);
    expect(done).toHaveBeenCalledTimes(1);
    expect(flaky).toHaveBeenCalledTimes(2);
  });

  it('a reaction and the record of it are one: half of it done is none of it', async () => {
    let fail = true;
    const { relay, events } = processWith({
      name: 'flujos',
      reactions: {
        proceso: async () => {
          await ds.query('SELECT 1');
          if (fail) throw new Error('a medias');
        },
      },
    });
    await publish(events, await newId(ds), 'C');
    await relay.deliverPending(organizationId);
    expect(await ds.query(`SELECT 1 FROM business_event_reactions WHERE organization_id = $1`, [organizationId])).toHaveLength(0);
    fail = false;
    await later();
    await relay.deliverPending(organizationId);
    expect(await ds.query(`SELECT 1 FROM business_event_reactions WHERE organization_id = $1`, [organizationId])).toHaveLength(1);
  });

  it('keeps the order of one entry’s events, and one entry never waits for another', async () => {
    const seen: string[] = [];
    const stuck = await newId(ds);
    let blocked = true;
    const registry = new BusinessEventConsumerRegistry();
    registry.register({
      name: 'flujos',
      events: [EVENT],
      handle: (event, once) =>
        once('proceso', async () => {
          if (blocked && event.payload['number'] === '1') throw new Error('todavía no');
          seen.push(String(event.payload['number']));
        }),
    });
    const relay = new BusinessEventRelayService(ds, registry);
    const { events } = processWith();
    await publish(events, stuck, '1');
    await publish(events, stuck, '2');
    await publish(events, await newId(ds), 'otro');

    await relay.deliverPending(organizationId);
    expect(seen).toEqual(['otro']);
    blocked = false;
    await later();
    await relay.deliverPending(organizationId);
    expect(seen).toEqual(['otro', '1', '2']);
  });

  it('two replicas delivering at once deliver each event once', async () => {
    const react = jest.fn(async () => undefined);
    const replicas = [1, 2, 3].map(() => processWith({ name: 'flujos', reactions: { proceso: react } }));
    for (const number of ['1', '2', '3', '4', '5', '6']) await publish(replicas[0].events, await newId(ds), number);
    const delivered = await Promise.all(replicas.map(({ relay }) => relay.deliverPending(organizationId)));
    expect(delivered.reduce((sum, count) => sum + count, 0)).toBe(6);
    expect(react).toHaveBeenCalledTimes(6);
  });
});
