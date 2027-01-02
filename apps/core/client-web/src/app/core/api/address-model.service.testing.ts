import { Provider } from '@angular/core';
import { Observable, of, throwError } from 'rxjs';
import type { AddressLocality, PublicAddressModel } from '@virtex/shared/types';
import { AddressModelService } from './address-model.service';

/**
 * Address models as `GET /localization/countries/:countryCode/address-model` answers them, abridged:
 * the server's own builder is checked against every market's declaration and its address rule
 * (`public-address-model.spec.ts`); these are the shapes a form meets.
 */
export const DO_ADDRESS_MODEL: PublicAddressModel = {
  countryCode: 'DO',
  market: true,
  street: { maxLength: null, requiredOfCompany: true },
  parts: [],
  locality: {
    label: 'City',
    labelKey: 'addresses.lines.city',
    coded: false,
    requiredOfCompany: true,
  },
  division: {
    label: 'Provincia',
    labelKey: 'fiscal.labels.province',
    requiredOfCompany: true,
  },
  divisions: [
    { code: '01', name: 'Distrito Nacional' },
    { code: '32', name: 'Santo Domingo' },
  ],
  postalCode: {
    label: 'Código postal',
    labelKey: 'fiscal.labels.postal_code',
    pattern: '^\\d{5}$',
    requiredOfCompany: false,
  },
};

export const US_ADDRESS_MODEL: PublicAddressModel = {
  countryCode: 'US',
  market: true,
  street: { maxLength: null, requiredOfCompany: true },
  parts: [],
  locality: {
    label: 'City',
    labelKey: 'addresses.lines.city',
    coded: false,
    requiredOfCompany: true,
  },
  division: {
    label: 'State',
    labelKey: 'fiscal.labels.state',
    requiredOfCompany: true,
  },
  divisions: [{ code: 'TX', name: 'Texas' }],
  postalCode: {
    label: 'ZIP code',
    labelKey: null,
    pattern: '^\\d{5}(-\\d{4})?$',
    requiredOfCompany: true,
  },
};

export const BR_ADDRESS_MODEL: PublicAddressModel = {
  countryCode: 'BR',
  market: true,
  street: { maxLength: 60, requiredOfCompany: true },
  parts: [
    {
      part: 'number',
      field: 'addressNumber',
      label: 'Número',
      labelKey: 'fiscal.labels.address_number',
      maxLength: 60,
      requiredOfCompany: true,
    },
    {
      part: 'complement',
      field: 'addressComplement',
      label: 'Complemento',
      labelKey: 'fiscal.labels.address_complement',
      maxLength: 60,
      requiredOfCompany: false,
    },
    {
      part: 'district',
      field: 'addressDistrict',
      label: 'Bairro',
      labelKey: 'fiscal.labels.district',
      maxLength: 60,
      requiredOfCompany: true,
    },
  ],
  locality: {
    label: 'Município',
    labelKey: 'fiscal.labels.municipality',
    coded: true,
    requiredOfCompany: true,
  },
  division: {
    label: 'Estado',
    labelKey: 'fiscal.labels.state',
    requiredOfCompany: true,
  },
  // Acre's municípios are not among the test's localities: its list fails, as a failed request would.
  divisions: [
    { code: 'AC', name: 'Acre' },
    { code: 'RJ', name: 'Rio de Janeiro' },
    { code: 'SP', name: 'São Paulo' },
  ],
  postalCode: {
    label: 'CEP',
    labelKey: null,
    pattern: '^\\d{5}-?\\d{3}$',
    requiredOfCompany: true,
  },
};

/** A country the product is not sold in: every line free. */
export const ES_ADDRESS_MODEL: PublicAddressModel = {
  countryCode: 'ES',
  market: false,
  street: { maxLength: null, requiredOfCompany: false },
  parts: [],
  locality: {
    label: 'City',
    labelKey: 'addresses.lines.city',
    coded: false,
    requiredOfCompany: false,
  },
  division: {
    label: 'State or province',
    labelKey: 'addresses.lines.state',
    requiredOfCompany: false,
  },
  divisions: null,
  postalCode: {
    label: 'Postal code',
    labelKey: 'addresses.lines.postal_code',
    pattern: null,
    requiredOfCompany: false,
  },
};

/** Some of the IBGE's municípios, by UF, as the localities endpoint lists them. */
export const BR_LOCALITIES: Readonly<Record<string, AddressLocality[]>> = {
  SP: [
    { code: '3509502', name: 'Campinas' },
    { code: '3550308', name: 'São Paulo' },
  ],
  RJ: [
    { code: '3303302', name: 'Niterói' },
    { code: '3304557', name: 'Rio de Janeiro' },
  ],
};

/** An `AddressModelService` over fixed answers; a country or division it does not hold fails, as a 404 would. */
export class TestAddressModelService {
  readonly modelRequests: string[] = [];
  readonly localityRequests: string[] = [];

  constructor(
    private readonly models: Readonly<Record<string, PublicAddressModel>>,
    private readonly localities: Readonly<
      Record<string, Readonly<Record<string, AddressLocality[]>>>
    >,
  ) {}

  modelOf(countryCode: string): Observable<PublicAddressModel> {
    this.modelRequests.push(countryCode);
    const model = this.models[countryCode];
    return model
      ? of(model)
      : throwError(() => new Error(`no address model for ${countryCode}`));
  }

  localitiesOf(
    countryCode: string,
    division: string,
  ): Observable<AddressLocality[]> {
    this.localityRequests.push(`${countryCode}/${division}`);
    const list = this.localities[countryCode]?.[division];
    return list
      ? of(list)
      : throwError(
          () => new Error(`no localities for ${countryCode}/${division}`),
        );
  }
}

/** Provide the test service with the usual models; the instance is returned to read what was asked. */
export function provideTestAddressModels(
  models: Readonly<Record<string, PublicAddressModel>> = {
    DO: DO_ADDRESS_MODEL,
    US: US_ADDRESS_MODEL,
    BR: BR_ADDRESS_MODEL,
    ES: ES_ADDRESS_MODEL,
  },
  localities: Readonly<
    Record<string, Readonly<Record<string, AddressLocality[]>>>
  > = { BR: BR_LOCALITIES },
): { provider: Provider; service: TestAddressModelService } {
  const service = new TestAddressModelService(models, localities);
  return {
    provider: { provide: AddressModelService, useValue: service },
    service,
  };
}
