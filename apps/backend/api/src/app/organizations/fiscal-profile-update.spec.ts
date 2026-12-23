import { Organization } from './entities/organization.entity';
import { OrganizationsService } from './organizations.service';

/**
 * The company's answers to what its tax authority requires were collected at signup and never
 * editable again, so a company whose income type changed — or that signed up before a field was
 * asked — could not give it, and every document that declares it could not be issued (audit
 * 2026-12-13, F-06). They are editable now, with the registration's own checks.
 */
describe('OrganizationsService.update — the fiscal profile', () => {
  const serviceFor = (organization: Partial<Organization>) => {
    const repository = {
      findOneBy: jest.fn(async () => ({ ...organization }) as Organization),
      save: jest.fn(async (value: Organization) => value),
    };
    const service = new OrganizationsService(repository as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, { record: async () => null } as never);
    return { service, repository };
  };
  const DOMINICAN = { id: 'org-1', country: 'DO', taxId: '131246753', taxpayerKind: 'company', fiscalProfile: { tipoIngreso: '01' } } as Partial<Organization>;

  it('stores a published answer, trimmed, and nothing the market does not ask for', async () => {
    const { service, repository } = serviceFor(DOMINICAN);
    const saved = await service.update('org-1', { fiscalProfile: { tipoIngreso: ' 04 ' } });
    expect(saved.fiscalProfile).toEqual({ tipoIngreso: '04' });
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a code the DGII does not publish', { tipoIngreso: '99' }],
    ['a required answer left out', {}],
    ['a key the market does not ask for', { tipoIngreso: '01', regimenFiscal: '601' }],
  ])('refuses %s', async (_case, fiscalProfile) => {
    const { service, repository } = serviceFor(DOMINICAN);
    await expect(service.update('org-1', { fiscalProfile })).rejects.toMatchObject({ messageKey: 'organizations.fiscal_profile_refused' });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('leaves the profile alone when the edit does not touch it', async () => {
    const { service } = serviceFor(DOMINICAN);
    const saved = await service.update('org-1', { phone: '8095550000' });
    expect(saved.fiscalProfile).toEqual({ tipoIngreso: '01' });
  });
});
