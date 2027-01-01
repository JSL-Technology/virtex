import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateSubsidiaryDto } from './dto/create-subsidiary.dto';
import { organizationsServiceWith } from './testing/organizations-service';
import { TaxpayerKind } from '../markets';

/**
 * A subsidiary is created stating whether it is a juridical or a natural person, as a signup is
 * (L-8b3a). It was created with no kind, its identifier checked against every scheme of its market
 * at once, and its documents could not state their issuer.
 */
describe('OrganizationsService.createSubsidiary — the kind of person', () => {
  const body = {
    legalName: 'QA Filial',
    taxId: 'GODE561231GR8',
    country: 'MX',
    ownership: 100,
  };

  it('is required by the request', async () => {
    const errors = await validate(plainToInstance(CreateSubsidiaryDto, body));
    expect(
      errors.find((error) => error.property === 'taxpayerKind')?.constraints,
    ).toEqual({
      isEnum: 'validation.taxpayer_kind.state_company_or_individual',
    });

    const stated = await validate(
      plainToInstance(CreateSubsidiaryDto, {
        ...body,
        taxpayerKind: 'individual',
      }),
    );
    expect(stated).toEqual([]);
  });

  it('selects the scheme the identifier is checked against', async () => {
    // Past the identifier, the market's catalogue is asked; here it answers that it does not
    // register the market, which ends the request before anything is written.
    const service = organizationsServiceWith({
      fiscalRegions: { registers: async () => false },
    });

    // A thirteen-character RFC is a persona física's: as a persona moral's it is not valid.
    await expect(
      service.createSubsidiary(
        'parent-1',
        { ...body, taxpayerKind: TaxpayerKind.COMPANY },
        'user-1',
      ),
    ).rejects.toMatchObject({
      messageKey: 'organizations.label_not_valid_name',
    });
    await expect(
      service.createSubsidiary(
        'parent-1',
        { ...body, taxpayerKind: TaxpayerKind.INDIVIDUAL },
        'user-1',
      ),
    ).rejects.toMatchObject({
      messageKey: 'organizations.tax_configuration_country_not_available_right',
    });
  });
});
