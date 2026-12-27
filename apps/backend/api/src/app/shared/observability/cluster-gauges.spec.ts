import Redis from 'ioredis';
import { register } from 'prom-client';
import '../../einvoicing/services/fiscal-metrics';
import { ClusterGauges } from './cluster-gauges';
import { environmentWith } from '../../config/testing/environment';

const KEY = 'metrics:cluster-gauges';
const PENDING = 'fiscal_submissions_backlog{country="DO",status="PENDING"}';

/** Against the Redis the suite runs with: what one replica measures, any of them answers. */
describe('ClusterGauges', () => {
  const config = environmentWith({ REDIS_HOST: 'localhost' });
  const redis = new Redis({ lazyConnect: true });
  let measuring: ClusterGauges;
  let other: ClusterGauges;
  let before: Record<string, string>;

  beforeAll(async () => (before = await redis.hgetall(KEY)));
  beforeEach(async () => {
    await redis.del(KEY);
    register.resetMetrics();
    measuring = new ClusterGauges(config);
    other = new ClusterGauges(config);
  });
  afterEach(() => [measuring, other].forEach((one) => one.onModuleDestroy()));
  afterAll(async () => {
    await redis.del(KEY);
    if (Object.keys(before).length) await redis.hset(KEY, before);
    redis.disconnect();
  });
  const backlog = (value: number, status = 'PENDING') => ({ fiscal_submissions_backlog: [{ labels: { country: 'DO', status }, value }] });

  it('answers on every replica what the last pass measured, whichever ran it', async () => {
    await measuring.publish('fiscal-submissions', backlog(500));
    await other.load();
    expect(await register.metrics()).toContain(`${PENDING} 500`);
    // The queue emptied, and the pass that saw it ran somewhere else.
    await measuring.publish('fiscal-submissions', { fiscal_submissions_backlog: [] });
    await other.load();
    expect(await register.metrics()).not.toContain(PENDING);
  });

  it('keeps each job its own readings', async () => {
    await measuring.publish('fiscal-submissions', backlog(3));
    await measuring.publish('deliveries', { fiscal_counterparty_deliveries_open: [{ labels: { country: 'DO', status: 'FAILED' }, value: 2 }] });
    await other.load();
    const text = await register.metrics();
    expect(text).toContain(`${PENDING} 3`);
    expect(text).toContain('fiscal_counterparty_deliveries_open{country="DO",status="FAILED"} 2');
  });

  it('says nothing once nobody measures, and ignores what another version measured', async () => {
    await measuring.publish('fiscal-submissions', { ...backlog(7), not_in_this_version: [{ labels: {}, value: 1 }] });
    await other.load();
    expect(await register.metrics()).toContain(`${PENDING} 7`);
    const stale = JSON.parse((await redis.hget(KEY, 'fiscal-submissions')) as string);
    await redis.hset(KEY, 'fiscal-submissions', JSON.stringify({ ...stale, at: Date.now() - 31 * 60_000 }));
    await other.load();
    expect(await register.metrics()).not.toContain(PENDING);
  });

  it('does not stop a scrape nor the job when Redis is down', async () => {
    const lost = new ClusterGauges(environmentWith({ REDIS_HOST: 'localhost', REDIS_PORT: '1' }));
    await expect(lost.publish('fiscal-submissions', backlog(1))).resolves.toBeUndefined();
    await expect(lost.load()).resolves.toBeUndefined();
    lost.onModuleDestroy();
  });
});
