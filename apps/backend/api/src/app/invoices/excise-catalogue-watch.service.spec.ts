import { register } from 'prom-client';
import { ExciseCatalogueWatchService } from './excise-catalogue-watch.service';

/** The official catalogue of specific excise amounts never runs out unnoticed (audit 2026-12-13, R-07). */
describe('ExciseCatalogueWatchService', () => {
  const watch = new ExciseCatalogueWatchService();
  const logger = (watch as unknown as { logger: { warn: jest.Mock; error: jest.Mock } }).logger;

  beforeEach(() => {
    logger.warn = jest.fn();
    logger.error = jest.fn();
  });

  it('reports the Dominican catalogue only, quietly while it has time left', async () => {
    const left = watch.report('2026-10-02');
    expect([...left.keys()]).toEqual(['DO']);
    expect(left.get('DO')).toBe(90);
    expect(logger.warn).not.toHaveBeenCalled();
    const metric = await register.getSingleMetric('excise_specific_catalogue_days_left')?.get();
    expect(metric?.values).toEqual([expect.objectContaining({ labels: { country: 'DO' }, value: 90 })]);
  });

  it('warns three weeks before the end and calls it an error once past it', () => {
    watch.report('2026-12-20');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('2026-12-31 (11 día(s))'));
    watch.report('2027-01-05');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('terminó el 2026-12-31'));
  });
});
