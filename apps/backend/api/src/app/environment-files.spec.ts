import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * What is read while the modules are imported (a decorator, the plans and their prices) was read
 * before the `.env` file was: written there, it did nothing.
 *
 * Here and not beside the reader, because it asks the modules that read on being imported.
 */
describe('the `.env` files of a checkout', () => {
  let directory: string;
  let previous: string;
  const original = process.env;

  beforeEach(() => {
    previous = process.cwd();
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'virtex-env-'));
    fs.writeFileSync(path.join(directory, '.env'), 'AUTH_THROTTLE_LIMIT=7\nSAAS_PRICE_PRO_USD=4321\nAPP_NAME=De .env\n');
    fs.writeFileSync(path.join(directory, '.env.local'), 'APP_NAME=De .env.local\n');
    process.chdir(directory);
  });
  afterEach(() => {
    process.env = original;
    process.chdir(previous);
    fs.rmSync(directory, { recursive: true, force: true });
  });

  /** The modules as a new process would load them. */
  const inNewProcess = <T>(variables: Record<string, string>, read: () => T): T => {
    process.env = { ...variables };
    let answer: T | undefined;
    jest.isolateModules(() => (answer = read()));
    return answer as T;
  };
  const load = () => (require('./config/environment') as typeof import('./config/environment')).processEnvironment();

  it('are read before the first module asks', () => {
    const plans = inNewProcess({ NODE_ENV: 'development' }, () => (require('./saas/saas.config') as typeof import('./saas/saas.config')).SAAS_PLANS);
    expect(plans.find(({ slug }) => slug === 'pro')?.monthlyPrices).toMatchObject({ USD: 4_321 });
    expect(inNewProcess({ NODE_ENV: 'development' }, () => (require('./auth/auth.config') as typeof import('./auth/auth.config')).AuthConfig.THROTTLE_LIMIT)).toBe(7);
  });

  it('give way to the process, and `.env.local` goes before `.env`', () => {
    expect(inNewProcess({ NODE_ENV: 'development' }, load).get('APP_NAME')).toBe('De .env.local');
    expect(inNewProcess({ NODE_ENV: 'development', APP_NAME: 'Del proceso' }, load).get('APP_NAME')).toBe('Del proceso');
  });

  it('are not read by a test run: its result cannot depend on the machine', () => {
    expect(inNewProcess({ NODE_ENV: 'test' }, load).get('APP_NAME')).toBe('Virtex');
  });
});
