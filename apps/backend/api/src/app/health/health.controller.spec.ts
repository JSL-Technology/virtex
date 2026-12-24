import { HttpStatus } from '@nestjs/common';
import { HealthController } from './health.controller';
import { ClamdScanner } from '../common/uploads/scanning/clamd-scanner';
import type { MalwareScanner } from '../common/uploads/scanning/malware-scanner';
import { FakeClamd } from '../common/uploads/testing/fake-clamd';
import { notScanning } from '../common/uploads/testing/scanners';
import { finishWhatIsInHand, resetEndingForTests } from '../shared/process/ending';

/**
 * What an orchestrator reads: readiness follows the database and Redis, and reports the malware
 * scanner without depending on it — the API without its scanner still serves everything but files.
 */
describe('HealthController', () => {
  let clamd: FakeClamd;
  beforeAll(async () => (clamd = await FakeClamd.start()));
  afterAll(() => clamd.stop());

  const answering = (up: boolean) => async () => {
    if (!up) throw new Error('ECONNREFUSED');
    return [];
  };
  function controller({ database = true, redis = true, scanner }: { database?: boolean; redis?: boolean; scanner: MalwareScanner }) {
    const queue = { name: 'account-jobs', getJobCounts: answering(redis) };
    return new HealthController(queue as never, { query: answering(database) } as never, scanner);
  }
  async function ready(health: HealthController) {
    let status = 0;
    const body = await health.ready({ status: (code: number) => (status = code) });
    return { status, body };
  }
  const checksOf = async (health: HealthController) => (await ready(health)).body.checks;
  const scanning = () => new ClamdScanner({ address: clamd.address, scanTimeoutMs: 2_000 });

  it('lives without asking anything', () => {
    expect(controller({ database: false, redis: false, scanner: notScanning() }).live()).toEqual({ status: 'ok' });
  });

  it('is ready when the database and Redis answer, and says the scanner does', async () => {
    expect(await ready(controller({ scanner: scanning() }))).toEqual({
      status: HttpStatus.OK,
      body: { status: 'ok', checks: { database: 'up', redis: 'up', malwareScanner: 'up' } },
    });
  });

  it('is not ready while the database or Redis does not answer', async () => {
    expect(await ready(controller({ database: false, scanner: scanning() }))).toEqual({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      body: { status: 'unavailable', checks: { database: 'down', redis: 'up', malwareScanner: 'up' } },
    });
    expect(await checksOf(controller({ redis: false, scanner: scanning() }))).toMatchObject({ redis: 'down' });
  });

  it('is not ready once the process was asked to end, whatever its dependencies answer', async () => {
    await finishWhatIsInHand(() => 0, 0);
    try {
      expect(await ready(controller({ scanner: scanning() }))).toEqual({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        body: { status: 'ending' },
      });
    } finally {
      resetEndingForTests();
    }
  });

  it('stays ready while the scanner does not answer, and says so: only files wait for it', async () => {
    const stopped = await FakeClamd.start();
    const { address } = stopped;
    await stopped.stop();
    expect(await ready(controller({ scanner: new ClamdScanner({ address, scanTimeoutMs: 2_000 }) }))).toEqual({
      status: HttpStatus.OK,
      body: { status: 'ok', checks: { database: 'up', redis: 'up', malwareScanner: 'down' } },
    });
  });

  it('reports a development process that scans nothing as off', async () => {
    expect(await checksOf(controller({ scanner: notScanning() }))).toMatchObject({ malwareScanner: 'off' });
  });
});
