import { Organization } from './entities/organization.entity';
import { organizationsServiceWith } from './testing/organizations-service';

/**
 * The company's address is judged whole by its country's model whenever a line of it moves (F-53a):
 * the NF-e writes the emitter's number, bairro and município from it, and its CEP is required as
 * at signup. At `413dfd21` this door checked the division alone; the postal code, the parts and
 * the locality went in as typed.
 */
describe('OrganizationsService.update — the address', () => {
  const serviceFor = (organization: Partial<Organization>) => {
    const repository = {
      findOneBy: jest.fn(async () => ({ ...organization }) as Organization),
      save: jest.fn(async (value: Organization) => value),
    };
    return {
      service: organizationsServiceWith({ organizationRepository: repository }),
      repository,
    };
  };
  const BRAZILIAN: Partial<Organization> = {
    id: 'org-1',
    country: 'BR',
    taxId: null,
    taxpayerKind: 'company',
    fiscalProfile: null,
    address: 'Avenida Paulista',
    addressNumber: null,
    addressComplement: null,
    addressDistrict: null,
    city: null,
    localityCode: null,
    state: 'SP',
    postalCode: '01310-200',
  };

  it('stores a Brazilian address with its parts and the município the IBGE names by its code', async () => {
    const { service } = serviceFor(BRAZILIAN);
    const saved = await service.update('org-1', {
      addressNumber: ' 1578 ',
      addressDistrict: 'Bela Vista',
      localityCode: '3550308',
    });
    expect(saved).toMatchObject({
      address: 'Avenida Paulista',
      addressNumber: '1578',
      addressDistrict: 'Bela Vista',
      city: 'São Paulo',
      localityCode: '3550308',
      state: 'SP',
    });
  });

  it('refuses, naming each line in the market’s words, what the emitter’s documents cannot go without', async () => {
    const { service, repository } = serviceFor(BRAZILIAN);
    await expect(
      service.update('org-1', { address: 'Avenida Paulista' }),
    ).rejects.toMatchObject({
      messageKey: 'addresses.refused',
      params: {
        lines: [
          { messageKey: 'fiscal.labels.address_number' },
          { messageKey: 'fiscal.labels.district' },
          { messageKey: 'fiscal.labels.municipality' },
        ],
        problems: [
          { line: 'number', reason: 'required' },
          { line: 'district', reason: 'required' },
          { line: 'localityCode', reason: 'required' },
        ],
      },
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('refuses a município of another state, and a CEP out of its shape', async () => {
    const { service, repository } = serviceFor({
      ...BRAZILIAN,
      addressNumber: '1578',
      addressDistrict: 'Bela Vista',
    });
    await expect(
      service.update('org-1', { localityCode: '3304557' }),
    ).rejects.toMatchObject({
      params: {
        problems: [
          { line: 'localityCode', reason: 'locality_outside_division' },
        ],
      },
    });
    await expect(
      service.update('org-1', {
        localityCode: '3550308',
        postalCode: '1310200',
      }),
    ).rejects.toMatchObject({
      params: { problems: [{ line: 'postalCode', reason: 'bad_postal_code' }] },
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('keeps the parts off an address whose market does not state them', async () => {
    const { service, repository } = serviceFor({
      id: 'org-1',
      country: 'DO',
      taxpayerKind: 'company',
      fiscalProfile: null,
      address: 'Av. Winston Churchill 1099',
      city: 'Santo Domingo',
      state: '01',
    });
    await expect(
      service.update('org-1', { addressDistrict: 'Piantini' }),
    ).rejects.toMatchObject({
      params: { problems: [{ line: 'district', reason: 'not_in_market' }] },
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('leaves the address alone when the edit does not touch it', async () => {
    const { service } = serviceFor(BRAZILIAN);
    const saved = await service.update('org-1', { phone: '1130000000' });
    expect(saved).toMatchObject({
      address: 'Avenida Paulista',
      addressNumber: null,
      localityCode: null,
    });
  });
});
