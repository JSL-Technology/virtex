import { Organization } from './entities/organization.entity';
import { TaxpayerKind } from '../markets';
import { organizationsServiceWith } from './testing/organizations-service';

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
    const service = organizationsServiceWith({ organizationRepository: repository });
    return { service, repository };
  };
  const DOMINICAN = {
    id: 'org-1',
    country: 'DO',
    taxId: '131246753',
    taxpayerKind: 'company',
    fiscalProfile: { tipoIngreso: '01' },
    address: 'Av. Winston Churchill 1099',
    city: 'Santo Domingo',
    state: '01',
  } as Partial<Organization>;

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
  /**
   * Whether the company is a juridical or a natural person selects the scheme its identifier is
   * checked against and the regimes its authority lets it declare (L-8b3a). A company could be given
   * an identifier without it, and nothing could correct it.
   */
  describe('the kind of person', () => {
    const MEXICAN = { id: 'org-1', country: 'MX', taxId: 'DEM010203AB5', taxpayerKind: 'company', fiscalProfile: { regimenFiscal: '601' } } as Partial<Organization>;

    it('refuses an identifier for a company that has not said which kind it is, and takes it with the kind', async () => {
      const { service, repository } = serviceFor({ id: 'org-1', country: 'DO', taxId: null, taxpayerKind: null, fiscalProfile: { tipoIngreso: '01' } });
      await expect(service.update('org-1', { taxId: '131246753' })).rejects.toMatchObject({ messageKey: 'organizations.taxpayer_kind_required' });
      expect(repository.save).not.toHaveBeenCalled();

      const saved = await service.update('org-1', { taxId: '131246753', taxpayerKind: TaxpayerKind.COMPANY });
      expect(saved).toMatchObject({ taxId: '131246753', taxpayerKind: 'company' });
    });

    it('checks the identifier under the kind stated', async () => {
      // A twelve-character RFC is a persona moral's: as a persona física's it is not valid.
      const { service, repository } = serviceFor(MEXICAN);
      await expect(service.update('org-1', { taxpayerKind: TaxpayerKind.INDIVIDUAL })).rejects.toMatchObject({
        messageKey: 'organizations.label_not_valid_name',
      });
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('judges the regime again under a corrected kind', async () => {
      // 601 is the general regime of personas morales: a persona física declares another.
      const { service, repository } = serviceFor(MEXICAN);
      const individual = { taxId: 'GODE561231GR8', taxpayerKind: TaxpayerKind.INDIVIDUAL };
      await expect(service.update('org-1', individual)).rejects.toMatchObject({ messageKey: 'organizations.fiscal_profile_refused' });
      expect(repository.save).not.toHaveBeenCalled();

      const saved = await service.update('org-1', { ...individual, fiscalProfile: { regimenFiscal: '612' } });
      expect(saved).toMatchObject({ taxpayerKind: 'individual', fiscalProfile: { regimenFiscal: '612' } });
    });
  });

  /**
   * The division of the address is stored in the one form signup stores, and a municipality is a
   * place within it (L-7). The profile edit wrote `state` unchecked, so a name got through, and the
   * e-CF read it back by comparing it without accents.
   */
  describe('the division of the address', () => {
    const IN_SANTO_DOMINGO = { ...DOMINICAN, state: '32', fiscalProfile: { tipoIngreso: '01', municipio: '320100' } } as Partial<Organization>;

    it.each([
      ['a name', 'Santo Domingo', 'unknown_division'],
      ['the schema\'s six-digit form', '320000', 'unknown_division'],
      ['nothing', '  ', 'required'],
    ])('refuses %s where the market codes its divisions', async (_case, state, reason) => {
      const { service, repository } = serviceFor(IN_SANTO_DOMINGO);
      await expect(service.update('org-1', { state })).rejects.toMatchObject({
        messageKey: 'addresses.refused',
        params: { lines: [{ messageKey: 'fiscal.labels.province' }], problems: [{ line: 'state', reason }] },
      });
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('stores a division as its code', async () => {
      const { service } = serviceFor({
        id: 'org-1',
        country: 'MX',
        taxId: 'DEM010203AB5',
        taxpayerKind: 'company',
        fiscalProfile: null,
        address: 'Paseo de la Reforma 222',
        city: 'Ciudad de México',
        postalCode: '06600',
      });
      const saved = await service.update('org-1', { state: ' cmx ' });
      expect(saved.state).toBe('CMX');
    });

    it('accepts a municipality within the province, and refuses one of another', async () => {
      const { service } = serviceFor(IN_SANTO_DOMINGO);
      expect((await service.update('org-1', { fiscalProfile: { tipoIngreso: '01', municipio: '320200' } })).fiscalProfile).toEqual({
        tipoIngreso: '01',
        municipio: '320200',
      });
      await expect(service.update('org-1', { fiscalProfile: { tipoIngreso: '01', municipio: '250700' } })).rejects.toMatchObject({
        messageKey: 'organizations.fiscal_profile_refused',
      });
    });

    it('re-checks the places already answered when the province moves, and only those', async () => {
      const { service, repository } = serviceFor(IN_SANTO_DOMINGO);
      // Santo Domingo Este is not in Santiago: the move alone is refused...
      await expect(service.update('org-1', { state: '25' })).rejects.toMatchObject({
        messageKey: 'organizations.fiscal_profile_refused',
      });
      expect(repository.save).not.toHaveBeenCalled();
      // ...and goes through with the answers as they stand in the new province.
      const saved = await service.update('org-1', { state: '25', fiscalProfile: { tipoIngreso: '01', municipio: '250700' } });
      expect(saved).toMatchObject({ state: '25', fiscalProfile: { tipoIngreso: '01', municipio: '250700' } });
    });

    it('does not re-judge, on a move, an answer that is not a place', async () => {
      // A required answer missing from a profile given before it was asked: the move is about the address.
      const { service } = serviceFor({ ...DOMINICAN, state: '32', fiscalProfile: { municipio: '320100' } });
      await expect(service.update('org-1', { state: '25' })).rejects.toMatchObject({ messageKey: 'organizations.fiscal_profile_refused' });
      const moved = await serviceFor({ ...DOMINICAN, state: '32', fiscalProfile: {} }).service.update('org-1', { state: '25' });
      expect(moved).toMatchObject({ state: '25', fiscalProfile: {} });
    });
  });
});
