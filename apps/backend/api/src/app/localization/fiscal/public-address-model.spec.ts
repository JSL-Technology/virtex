import type { PublicAddressModel } from '@virtex/shared/types';
import {
  allMarkets,
  knownMarket,
  localitiesOf,
  storedAddress,
  type AddressInput,
} from '../../markets';
import {
  addressModelOrRefuse,
  publicAddressModel,
  publicLocalities,
} from './public-address-model';

/** The refusal a call makes, for its key and parameters. */
function refusal(call: () => unknown): {
  status: number;
  messageKey: string;
  params: Record<string, unknown>;
} {
  try {
    call();
  } catch (error) {
    const { messageKey, params } = error as {
      messageKey: string;
      params: Record<string, unknown>;
    };
    return {
      status: (error as { getStatus(): number }).getStatus(),
      messageKey,
      params,
    };
  }
  throw new Error('the call was not refused');
}

/** A company's address in the model's country: every line the model has, each with a value it admits. */
function fullCompanyAddress(model: PublicAddressModel): AddressInput {
  const examples = knownMarket(model.countryCode)?.profile.examples;
  const division = model.divisions?.[0]?.code ?? 'Somewhere';
  const input: Record<string, string> = { address: 'Calle 1', state: division };
  for (const part of model.parts) input[part.part] = 'X';
  if (model.locality.coded)
    input['localityCode'] = publicLocalities(
      model.countryCode,
      division,
    )[0].code;
  else input['city'] = examples?.city || 'Somewhere';
  if (examples?.postalCode) input['postalCode'] = examples.postalCode;
  return input;
}

/** The lines of the model and whether the company's own address must state each. */
function linesOf(
  model: PublicAddressModel,
): Array<{ line: keyof AddressInput; required: boolean }> {
  return [
    { line: 'address', required: model.street.requiredOfCompany },
    ...model.parts.map((part) => ({
      line: part.part,
      required: part.requiredOfCompany,
    })),
    {
      line: model.locality.coded ? 'localityCode' : 'city',
      required: model.locality.requiredOfCompany,
    },
    { line: 'state', required: model.division.requiredOfCompany },
    { line: 'postalCode', required: model.postalCode.requiredOfCompany },
  ];
}

/** What every form draws an address by (F-53a). */
describe('public address model', () => {
  it('describes Brazil’s addresses as the NF-e writes them', () => {
    const model = publicAddressModel('br');
    expect(model).toMatchObject({
      countryCode: 'BR',
      market: true,
      street: { maxLength: 60, requiredOfCompany: true },
      locality: {
        label: 'Município',
        labelKey: 'fiscal.labels.municipality',
        coded: true,
        requiredOfCompany: true,
      },
      division: { requiredOfCompany: true },
      postalCode: {
        pattern: knownMarket('BR')?.profile.address.postalCodePattern,
      },
    });
    expect(model?.parts).toEqual([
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
    ]);
    expect(model?.divisions).toContainEqual({
      code: 'SP',
      name: expect.any(String),
    });
  });

  it('gives a Dominican address no parts and a city the company names as it is written', () => {
    const model = publicAddressModel('DO');
    expect(model?.parts).toEqual([]);
    expect(model?.locality).toEqual({
      label: 'City',
      labelKey: 'addresses.lines.city',
      coded: false,
      requiredOfCompany: true,
    });
    expect(model?.divisions).toContainEqual({
      code: '01',
      name: 'Distrito Nacional',
    });
  });

  it('names Chile’s comuna, which its documents read in place of the city, and does not code it', () => {
    expect(publicAddressModel('CL')?.locality).toEqual({
      label: 'Comuna',
      labelKey: 'fiscal.labels.commune',
      coded: false,
      requiredOfCompany: true,
    });
  });

  it('writes an address of a country the product is not sold in freely, as the server stores it', () => {
    expect(publicAddressModel('ES')).toEqual({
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
    });
    expect(
      storedAddress(
        'ES',
        {
          address: 'Gran Vía 1',
          city: 'Madrid',
          state: 'Madrid',
          postalCode: '28013',
        },
        'company',
      ),
    ).toMatchObject({ ok: true });
  });

  it('has no model for a word or a code that names no country', () => {
    for (const code of ['Brasil', 'XX', '', ' ', 'B1'])
      expect(publicAddressModel(code)).toBeNull();
    expect(refusal(() => addressModelOrRefuse('Brasil'))).toEqual({
      status: 404,
      messageKey: 'addresses.unknown_country',
      params: { countryCode: 'Brasil' },
    });
  });

  // The form requires what the server refuses a company without, and nothing else: one rule, read
  // by both halves, in every market.
  it.each(allMarkets().map((market) => [market.code]))(
    'asks of a company in %s exactly the lines the server will not store its address without',
    (code) => {
      const model = publicAddressModel(code);
      if (!model) throw new Error(`no model for ${code}`);
      const full = fullCompanyAddress(model);
      expect(storedAddress(code, full, 'company')).toMatchObject({ ok: true });
      for (const { line, required } of linesOf(model)) {
        const without = storedAddress(
          code,
          { ...full, [line]: undefined },
          'company',
        );
        if (line === 'state' && model.locality.coded) {
          // The form asks the division to offer its localities; the server reads it off the
          // locality the address names, and stores that one.
          expect(without).toMatchObject({
            ok: true,
            address: { state: full.state },
          });
        } else if (required) {
          expect(without).toEqual({
            ok: false,
            problems: [{ line, reason: 'required' }],
          });
        } else {
          expect(without).toMatchObject({ ok: true });
        }
        // A customer's address may leave out any line.
        expect(
          storedAddress(code, { ...full, [line]: undefined }, 'party'),
        ).toMatchObject({ ok: true });
      }
    },
  );

  it('lists the municipalities of a UF from the IBGE’s catalogue, in the order Portuguese sorts them', () => {
    const localities = publicLocalities('br', 'sp');
    expect(localities).toHaveLength(localitiesOf('BR', 'SP').length);
    expect(localities).toContainEqual({ code: '3550308', name: 'São Paulo' });
    expect(localities.every((locality) => locality.code.startsWith('35'))).toBe(
      true,
    );
    const collator = new Intl.Collator('pt-BR');
    expect(
      [...localities].sort((a, b) => collator.compare(a.name, b.name)),
    ).toEqual(localities);
  });

  it('refuses the localities of a country that does not code them, or of a division that is not its own', () => {
    expect(refusal(() => publicLocalities('DO', '01'))).toEqual({
      status: 404,
      messageKey: 'addresses.localities_not_coded',
      params: { countryCode: 'DO' },
    });
    expect(refusal(() => publicLocalities('BR', 'São Paulo'))).toEqual({
      status: 404,
      messageKey: 'addresses.unknown_division',
      params: { countryCode: 'BR', division: 'São Paulo' },
    });
    expect(refusal(() => publicLocalities('Brasil', 'SP')).messageKey).toBe(
      'addresses.localities_not_coded',
    );
  });
});
