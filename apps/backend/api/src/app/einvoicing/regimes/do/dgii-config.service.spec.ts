import { DgiiConfigService, dgiiEnvironmentOf } from './dgii-config.service';
import { FiscalEnvironment } from '../../entities/fiscal-regime-settings.entity';
import { ProcessFiscalBinding } from '../../services/process-fiscal-binding';
import { resolveDgiiEndpoints } from './dgii-endpoints';

/**
 * EINV-04 (audit 2026-10-31): the DGII environment was one per process, CerteCF when unset, so a
 * SaaS could not have tenants in certification and in production at once — and a production
 * deployment that forgot the variable filed every tenant's e-CF where they have no validity.
 */
describe('DgiiConfigService — the environment is the tenant’s', () => {
  const originalNodeEnv = process.env['NODE_ENV'];
  afterEach(() => {
    process.env['NODE_ENV'] = originalNodeEnv;
  });
  function service(env: Record<string, string | undefined>, saved: Record<string, FiscalEnvironment>) {
    process.env['NODE_ENV'] = env['NODE_ENV'];
    const config = { get: (key: string) => env[key] };
    const settings = {
      findOne: jest.fn(async ({ where }: { where: { organizationId: string } }) =>
        saved[where.organizationId] ? { id: 'x', environment: saved[where.organizationId] } : null,
      ),
    };
    // One company in the database, unless a test says otherwise (only the deprecated switch counts).
    const directory = { query: jest.fn(async () => [{ n: Number(env['COMPANIES'] ?? 1) }]) };
    return new DgiiConfigService(config as never, settings as never, new ProcessFiscalBinding(config as never, directory as never));
  }
  const saved = { prod: FiscalEnvironment.PRODUCTION, cert: FiscalEnvironment.CERTIFICATION };

  it('sends each tenant to its own environment in production', async () => {
    const svc = service({ NODE_ENV: 'production' }, saved);
    expect(await svc.environmentFor('prod')).toBe('Produccion');
    expect(await svc.environmentFor('cert')).toBe('CerteCF');
    // A tenant that never saved its settings is certified first, never filed for real by default.
    expect(await svc.environmentFor('new')).toBe('CerteCF');
  });

  it('uses the process variable in production only where the deployment is allowed to, and only for tenants that never saved settings', async () => {
    // A deployment that configures a fiscal channel process-wide binds it to its company, with the
    // same binding every other regime reads (`ProcessFiscalBinding`, AUDIT-012).
    const allowed = service(
      { NODE_ENV: 'production', EINVOICE_DO_ENVIRONMENT: 'Produccion', EINVOICE_PROCESS_TENANT: 'new' },
      saved,
    );
    expect(await allowed.environmentFor('new')).toBe('Produccion');
    // Any other company without settings is certified first: the process environment is not its.
    expect(await allowed.environmentFor('another')).toBe('CerteCF');
    // A tenant that saved its own settings is unaffected either way.
    expect(await allowed.environmentFor('cert')).toBe('CerteCF');

    // Without the switch the variable decides nothing: a SaaS tenant's channel is its own.
    const notAllowed = service({ NODE_ENV: 'production', EINVOICE_DO_ENVIRONMENT: 'Produccion' }, saved);
    expect(await notAllowed.environmentFor('new')).toBe('CerteCF');
    expect(await notAllowed.environmentFor('prod')).toBe('Produccion');
  });

  it('the deprecated switch pins the environment only while the database holds one company', async () => {
    const env = { NODE_ENV: 'production', EINVOICE_DO_ENVIRONMENT: 'Produccion', EINVOICE_PROCESS_CREDENTIALS: 'allow' };
    expect(await service(env, saved).environmentFor('new')).toBe('Produccion');
    expect(await service({ ...env, COMPANIES: '2' }, saved).environmentFor('new')).toBe('CerteCF');
  });

  /**
   * The endpoint overrides are a deployment's lever for the day the DGII republishes a host or a
   * path — not a tenant's channel. They were read in every process, so one variable pointed every
   * tenant of a SaaS at one host; the DGII was the last regime whose channel a process variable
   * could decide (plan, fase 3).
   */
  describe('the endpoint overrides', () => {
    const urls = {
      EINVOICE_DO_BASE_URL: 'https://ecf.example.test/pinned',
      EINVOICE_DO_RECEPTION_URL: 'https://ecf.example.test/pinned/recepcion',
    };

    it('are ignored in a process that was not allowed to pin them', async () => {
      const svc = service({ NODE_ENV: 'production', ...urls }, saved);
      const endpoints = await svc.endpointsFor('prod');

      expect(endpoints.reception).toBe('https://ecf.dgii.gov.do/ecf/recepcion/api/facturaselectronicas');
      expect(endpoints.seed.startsWith('https://ecf.dgii.gov.do/ecf/')).toBe(true);
    });

    it('are used where the deployment said so, and where it is development', async () => {
      const allowed = service(
        { NODE_ENV: 'production', ...urls, EINVOICE_PROCESS_TENANT: 'prod' },
        saved,
      );
      const pinned = await allowed.endpointsFor('prod');
      expect(pinned.reception).toBe(urls.EINVOICE_DO_RECEPTION_URL);
      // `baseUrl` pins the rest at once, which is what differs between the DGII's own environments.
      expect(pinned.seed).toBe('https://ecf.example.test/pinned/autenticacion/api/autenticacion/semilla');

      const development = service({ NODE_ENV: 'development', ...urls }, saved);
      expect((await development.endpointsFor('prod')).reception).toBe(urls.EINVOICE_DO_RECEPTION_URL);
    });

    it('says so when it ignores them, naming the variables', async () => {
      const svc = service({ NODE_ENV: 'production', ...urls }, saved);
      const warn = jest.spyOn((svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn');

      await svc.endpointsFor('prod');
      await svc.endpointsFor('prod');

      // Once per process, naming what was ignored and how to allow it: an override that silently
      // does nothing is how a deployment believes it is filing somewhere it is not.
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('EINVOICE_DO_BASE_URL');
      expect(warn.mock.calls[0][0]).toContain('EINVOICE_DO_RECEPTION_URL');
      expect(warn.mock.calls[0][0]).toContain('EINVOICE_PROCESS_TENANT');
    });
  });

  it('lets development point every tenant at TesteCF', async () => {
    const svc = service({ NODE_ENV: 'development', EINVOICE_DO_ENVIRONMENT: 'TesteCF' }, saved);
    expect(await svc.environmentFor('prod')).toBe('TesteCF');
  });

  it('resolves the endpoints of the tenant’s environment', async () => {
    const svc = service({ NODE_ENV: 'production' }, saved);
    const prod = await svc.endpointsFor('prod');
    const cert = await svc.endpointsFor('cert');
    expect(prod.reception).not.toBe(cert.reception);
    expect(prod.reception.startsWith('https://ecf.dgii.gov.do/ecf/')).toBe(true);
    expect(cert.reception.startsWith('https://ecf.dgii.gov.do/certecf/')).toBe(true);
  });

  it('puts the consumo services on their own host, at the paths of the DGII service description', async () => {
    const svc = service({ NODE_ENV: 'production' }, saved);
    const prod = await svc.endpointsFor('prod');
    expect(prod).toMatchObject({
      seed: 'https://ecf.dgii.gov.do/ecf/autenticacion/api/autenticacion/semilla',
      validateSeed: 'https://ecf.dgii.gov.do/ecf/autenticacion/api/autenticacion/validarsemilla',
      reception: 'https://ecf.dgii.gov.do/ecf/recepcion/api/facturaselectronicas',
      receptionConsumo: 'https://fc.dgii.gov.do/ecf/recepcionfc/api/recepcion/ecf',
      consumoSummaryStatus: 'https://fc.dgii.gov.do/ecf/consultarfce/api/Consultas/Consulta',
      status: 'https://ecf.dgii.gov.do/ecf/consultaresultado/api/consultas/estado',
      trackIds: 'https://ecf.dgii.gov.do/ecf/consultatrackids/api/trackids/consulta',
      ecfValidity: 'https://ecf.dgii.gov.do/ecf/consultaestado/api/consultas/estado',
      commercialApproval: 'https://ecf.dgii.gov.do/ecf/aprobacioncomercial/api/aprobacioncomercial',
      voidRange: 'https://ecf.dgii.gov.do/ecf/anulacionrangos/api/operaciones/anularrango',
      timbre: 'https://ecf.dgii.gov.do/ecf/consultatimbre',
      timbreConsumo: 'https://fc.dgii.gov.do/ecf/consultatimbrefc',
    });
    expect((await svc.endpointsFor('cert')).receptionConsumo).toBe('https://fc.dgii.gov.do/certecf/recepcionfc/api/recepcion/ecf');
  });

  it('reads the receptor directory where the DGII publishes it, and has none in certification', async () => {
    const svc = service({ NODE_ENV: 'production' }, saved);
    expect((await svc.endpointsFor('prod')).directory).toBe(
      'https://ecf.dgii.gov.do/ecf/consultadirectorio/api/consultas/obtenerdirectorioporrnc',
    );
    expect((await svc.endpointsFor('cert')).directory).toBeNull();
    // Nor a trackId lookup (audit 2026-12-13, H-02): asking there answered 404 every time.
    expect((await svc.endpointsFor('cert')).trackIds).toBeNull();
    expect((await svc.endpointsFor('prod')).trackIds).toBe('https://ecf.dgii.gov.do/ecf/consultatrackids/api/trackids/consulta');
    const dev = service({ NODE_ENV: 'development', EINVOICE_DO_ENVIRONMENT: 'TesteCF' }, {});
    expect((await dev.endpointsFor('any')).directory).toBe(
      'https://ecf.dgii.gov.do/testecf/consultadirectorio/api/consultas/obtenerdirectorioporrnc',
    );
  });

  it('builds no status query and no range annulment for certification, where the DGII publishes neither (R-21)', async () => {
    // *Descripción Técnica Servicios DGII*, bitácora of 28-12-2020: «Se quitaron las URL del servicio
    // de anulación rangos, consulta estado, consulta trackids y consulta directorio para el ambiente
    // de certificación».
    const svc = service({ NODE_ENV: 'production' }, saved);
    const cert = await svc.endpointsFor('cert');
    expect(cert.ecfValidity).toBeNull();
    expect(cert.voidRange).toBeNull();
    // What certification does publish is still there.
    expect(cert.status).toBe('https://ecf.dgii.gov.do/certecf/consultaresultado/api/consultas/estado');
    expect(cert.commercialApproval).toBe('https://ecf.dgii.gov.do/certecf/aprobacioncomercial/api/aprobacioncomercial');
    const prod = await svc.endpointsFor('prod');
    expect(prod.ecfValidity).toBe('https://ecf.dgii.gov.do/ecf/consultaestado/api/consultas/estado');
    expect(prod.voidRange).toBe('https://ecf.dgii.gov.do/ecf/anulacionrangos/api/operaciones/anularrango');
    expect(resolveDgiiEndpoints('TesteCF').voidRange).toBe('https://ecf.dgii.gov.do/testecf/anulacionrangos/api/operaciones/anularrango');
    // A pinned host (a simulator) answers every service, certification included.
    const pinned = resolveDgiiEndpoints('CerteCF', { baseUrl: 'http://simulador.local/certecf' });
    expect(pinned.ecfValidity).toBe('http://simulador.local/certecf/consultaestado/api/consultas/estado');
    expect(pinned.voidRange).toBe('http://simulador.local/certecf/anulacionrangos/api/operaciones/anularrango');
  });
});

describe('dgiiEnvironmentOf (audit 2026-12-13, F-01)', () => {
  it('maps the company environment onto the DGII’s three', () => {
    expect(dgiiEnvironmentOf(FiscalEnvironment.TEST)).toBe('TesteCF');
    expect(dgiiEnvironmentOf(FiscalEnvironment.CERTIFICATION)).toBe('CerteCF');
    expect(dgiiEnvironmentOf(FiscalEnvironment.PRODUCTION)).toBe('Produccion');
    // Anything unknown is never production.
    expect(dgiiEnvironmentOf('bogus' as FiscalEnvironment)).toBe('CerteCF');
    expect(dgiiEnvironmentOf(undefined)).toBe('CerteCF');
  });
});
