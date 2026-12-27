import { PrometheusController } from '@willsoto/nestjs-prometheus';
import { MetricsController } from './metrics.controller';
import { environmentWith } from '../config/testing/environment';

describe('MetricsController', () => {
  const TOKEN = 'scraper-token-scraper-token-0001';
  const controller = (token: string | undefined) =>
    new MetricsController(environmentWith({ METRICS_TOKEN: token }), { load: async () => undefined } as never);

  beforeEach(() => {
    jest.spyOn(PrometheusController.prototype, 'index').mockResolvedValue('# metrics');
  });
  afterEach(() => jest.restoreAllMocks());

  it('answers the scraper that presents the token', async () => {
    await expect(controller(TOKEN).index({}, `Bearer ${TOKEN}`)).resolves.toBe('# metrics');
    await expect(controller(TOKEN).index({}, `bearer   ${TOKEN}  `)).resolves.toBe('# metrics');
  });

  it('does not exist for anyone else, nor when no token is configured', async () => {
    for (const header of [undefined, '', 'Bearer', `Bearer ${TOKEN}x`, `Basic ${TOKEN}`, TOKEN]) {
      await expect(controller(TOKEN).index({}, header)).rejects.toMatchObject({ messageKey: 'common.not_found' });
    }
    await expect(controller(undefined).index({}, `Bearer ${TOKEN}`)).rejects.toMatchObject({ messageKey: 'common.not_found' });
  });

  it('refuses an oversized header at once, without scanning it', async () => {
    const started = process.hrtime.bigint();
    await expect(controller(TOKEN).index({}, `bearer ${' '.repeat(100_000)}x`)).rejects.toMatchObject({
      messageKey: 'common.not_found',
    });
    expect(Number(process.hrtime.bigint() - started) / 1e6).toBeLessThan(50);
  });
});
