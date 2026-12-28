import axios from 'axios';
import { availabilityOf, DgiiServiceStatusService } from './dgii-service-status.service';
import { environmentWith } from '../../../config/testing/environment';
import { useEnvironment } from '../../../config/testing/use-environment';

/** The DGII's status portal before retrying (lesson L-11; Estándares de Comportamiento §5). */
describe('DgiiServiceStatusService', () => {
  let get: jest.SpyInstance;
  const dgiiConfig = { environmentFor: jest.fn(async () => 'Produccion') };
  const service = (key?: string) => new DgiiServiceStatusService(environmentWith({ EINVOICE_DO_STATUS_API_KEY: key }), dgiiConfig as never);

  useEnvironment({ EXTERNAL_EFFECTS: 'all' });
  beforeEach(() => {
    // Never calls through: an unanswered call is a refusal, not a request to the real portal (A-08).
    get = jest.spyOn(axios, 'get').mockRejectedValue(new Error('no network in tests'));
  });
  afterEach(() => get.mockRestore());

  it('reads the verdict as the portal writes it', () => {
    expect(availabilityOf({ estado: 'Disponible' })).toBe(true);
    expect(availabilityOf({ Estado: 'No Disponible' })).toBe(false);
    expect(availabilityOf({ estado: 'Mantenimiento' })).toBeNull();
    expect(availabilityOf('<html/>')).toBeNull();
  });

  it('is unknown without the DGII’s key, and asks nothing', async () => {
    await expect(service(undefined).available('org')).resolves.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('asks for the tenant’s environment with the key, once a minute per environment', async () => {
    get.mockResolvedValueOnce({ data: { estado: 'No Disponible' } });
    const status = service('clave-de-la-dgii');
    await expect(status.available('org-1')).resolves.toBe(false);
    await expect(status.available('org-2')).resolves.toBe(false);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0]).toBe('https://statusecf.dgii.gov.do/api/estatusservicios/verificarestado');
    expect(get.mock.calls[0][1]).toMatchObject({ params: { ambiente: 2 }, headers: { Authorization: 'clave-de-la-dgii' } });
  });

  it('never blocks on its own failure', async () => {
    get.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    await expect(service('clave-de-la-dgii').available('org')).resolves.toBeNull();
  });
});
