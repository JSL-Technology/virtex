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

  it('reports the Dominican catalogue only, quietly while it has time left', () => {
    const left = watch.report('2026-10-02');
    expect([...left.keys()]).toEqual(['DO']);
    expect(left.get('DO')).toBe(90);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('counts the metric when it is read, on every replica: the daily report runs on one', async () => {
    watch.report();
    jest.useFakeTimers({ now: new Date('2026-10-02T15:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      const metric = await register.getSingleMetric('excise_specific_catalogue_days_left')?.get();
      expect(metric?.values).toEqual([expect.objectContaining({ labels: { country: 'DO' }, value: 90 })]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('counts the days on each market’s calendar: the last evening in Santo Domingo is not past the end', () => {
    // 2027-01-01T02:00Z is 22:00 on 31-dic-2026 in Santo Domingo, the catalogue's last day in force.
    jest.useFakeTimers({ now: new Date('2027-01-01T02:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      expect(watch.report().get('DO')).toBe(0);
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('2026-12-31 (0 día(s))'));
    } finally {
      jest.useRealTimers();
    }
  });

  it('warns three weeks before the end and calls it an error once past it', () => {
    watch.report('2026-12-20');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('2026-12-31 (11 día(s))'));
    watch.report('2027-01-05');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('terminó el 2026-12-31'));
  });
});
