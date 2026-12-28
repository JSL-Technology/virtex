import { Counter, Gauge, Registry } from 'prom-client';
import { MetricsService } from './metrics.service';
import { environmentWith, type Variables } from '../config/testing/environment';

/** Audit 2026-12-18, R-04: during a rollout, or after a way back, which replica runs which version. */
describe('MetricsService, virtex_build_info', () => {
  async function published(settings: Variables): Promise<string> {
    const registry = new Registry();
    const build = new Gauge({ name: 'virtex_build_info', help: 'x', labelNames: ['version', 'commit'], registers: [registry] });
    new MetricsService({} as Counter<string>, {} as Counter<string>, {} as Gauge<string>, build, environmentWith(settings));
    return registry.metrics();
  }

  it('names the version and the commit this process was built from', async () => {
    await expect(published({ APP_VERSION: '1.4.0', GIT_COMMIT: '784df47d' })).resolves.toContain('virtex_build_info{version="1.4.0",commit="784df47d"} 1');
  });

  it('says it does not know, instead of an empty label, outside a published image', async () => {
    await expect(published({ APP_VERSION: '', GIT_COMMIT: '' })).resolves.toContain('virtex_build_info{version="unknown",commit="unknown"} 1');
  });
});
