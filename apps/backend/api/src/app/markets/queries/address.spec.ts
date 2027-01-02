import {
  addressLineLabelKey,
  localitiesOf,
  localityOf,
  storedAddress,
  type AddressInput,
} from './address';

/**
 * One rule for every stored address (F-53a): the model of the address's own country decides which
 * lines it has, how its locality is named and what the company's own must state.
 */
describe('storedAddress', () => {
  const paulista: AddressInput = {
    address: ' Avenida Paulista ',
    number: '1578',
    complement: 'Andar 4',
    district: 'Bela Vista',
    localityCode: '3550308',
    state: 'sp',
    postalCode: '01310-200',
  };
  const problems = (
    country: string | null,
    input: AddressInput,
    holder: 'company' | 'party' = 'party',
  ) => {
    const result = storedAddress(country, input, holder);
    return result.ok ? [] : result.problems;
  };

  it('stores a Brazilian address with its parts, the município by its IBGE code and the catalogue’s name', () => {
    expect(storedAddress('BR', paulista, 'company')).toEqual({
      ok: true,
      address: {
        address: 'Avenida Paulista',
        number: '1578',
        complement: 'Andar 4',
        district: 'Bela Vista',
        city: 'São Paulo',
        localityCode: '3550308',
        state: 'SP',
        postalCode: '01310-200',
      },
    });
  });

  it('takes the state from the município where the address names none, and refuses two places', () => {
    const { state: _state, ...withoutState } = paulista;
    const result = storedAddress('BR', withoutState, 'party');
    expect(result.ok && result.address.state).toBe('SP');
    expect(problems('BR', { ...paulista, state: 'RJ' })).toEqual([
      { line: 'localityCode', reason: 'locality_outside_division' },
    ]);
  });

  it('refuses a code the IBGE has not published, or one of another shape', () => {
    expect(problems('BR', { ...paulista, localityCode: '3550399' })).toEqual([
      { line: 'localityCode', reason: 'unknown_locality' },
    ]);
    expect(problems('BR', { ...paulista, localityCode: '355030' })).toEqual([
      { line: 'localityCode', reason: 'unknown_locality' },
    ]);
  });

  it('does not look a typed city up: a Brazilian locality is named by its code, and its name is the catalogue’s', () => {
    const { localityCode: _code, ...typed } = paulista;
    expect(problems('BR', { ...typed, city: 'São Paulo' })).toEqual([
      { line: 'city', reason: 'locality_not_coded' },
    ]);
    expect(problems('BR', { ...paulista, city: 'Sao Paulo' })).toEqual([
      { line: 'city', reason: 'city_not_locality' },
    ]);
    const named = storedAddress(
      'BR',
      { ...paulista, city: 'São Paulo' },
      'party',
    );
    expect(named.ok && named.address.city).toBe('São Paulo');
  });

  it('asks of the company what its documents cannot go without, and of a customer nothing', () => {
    const bare: AddressInput = { address: 'Avenida Paulista', state: 'SP' };
    expect(problems('BR', bare, 'company')).toEqual([
      { line: 'number', reason: 'required' },
      { line: 'district', reason: 'required' },
      { line: 'localityCode', reason: 'required' },
      { line: 'postalCode', reason: 'required' },
    ]);
    expect(problems('BR', bare, 'party')).toEqual([]);
    // In every market the issuer states its street, its locality and its division.
    expect(problems('DO', {}, 'company')).toEqual([
      { line: 'address', reason: 'required' },
      { line: 'city', reason: 'required' },
      { line: 'state', reason: 'required' },
    ]);
    expect(problems('DO', {}, 'party')).toEqual([]);
    // Outside the product's markets nothing is required of anyone.
    expect(problems('ES', {}, 'company')).toEqual([]);
    // The complement is never required.
    const { complement: _complement, ...withoutComplement } = paulista;
    expect(problems('BR', withoutComplement, 'company')).toEqual([]);
  });

  it('keeps no part its market does not declare, and no locality code where there is no catalogue', () => {
    expect(
      problems('DO', {
        address: 'Av. Winston Churchill',
        number: '1099',
        state: '01',
      }),
    ).toEqual([{ line: 'number', reason: 'not_in_market' }]);
    expect(
      problems('DO', {
        city: 'Santo Domingo',
        localityCode: '010101',
        state: '01',
      }),
    ).toEqual([{ line: 'localityCode', reason: 'not_in_market' }]);
    // A country the product is not sold in is written as text, and states no parts either.
    expect(
      problems('ES', {
        address: 'Gran Vía',
        district: 'Centro',
        state: 'Madrid',
      }),
    ).toEqual([{ line: 'district', reason: 'not_in_market' }]);
    const spanish = storedAddress(
      'ES',
      {
        address: 'Gran Vía 1',
        city: 'Madrid',
        state: 'Madrid',
        postalCode: '28013',
      },
      'party',
    );
    expect(spanish.ok && spanish.address).toMatchObject({
      city: 'Madrid',
      state: 'Madrid',
      postalCode: '28013',
    });
  });

  it('holds the division to the market’s codes, the postal code to its shape and each part to its length', () => {
    expect(problems('BR', { ...paulista, state: 'São Paulo' })).toEqual([
      { line: 'state', reason: 'unknown_division' },
    ]);
    expect(problems('BR', { ...paulista, postalCode: '1310-200' })).toEqual([
      { line: 'postalCode', reason: 'bad_postal_code' },
    ]);
    expect(problems('BR', { ...paulista, district: 'x'.repeat(61) })).toEqual([
      { line: 'district', reason: 'too_long' },
    ]);
    expect(problems('BR', { ...paulista, address: 'x'.repeat(61) })).toEqual([
      { line: 'address', reason: 'too_long' },
    ]);
    expect(problems('US', { state: 'Texas' })).toEqual([
      { line: 'state', reason: 'unknown_division' },
    ]);
  });

  it('refuses a line that is not text, and stores a blank one as none', () => {
    expect(problems('BR', { ...paulista, number: 1578 })).toEqual([
      { line: 'number', reason: 'not_text' },
    ]);
    const blank = storedAddress(
      'BR',
      { ...paulista, complement: '   ' },
      'party',
    );
    expect(blank.ok && blank.address.complement).toBeNull();
  });

  it('names each line by its market’s word, and by a generic one where it has none', () => {
    expect(addressLineLabelKey('BR', 'district')).toBe(
      'fiscal.labels.district',
    );
    expect(addressLineLabelKey('BR', 'localityCode')).toBe(
      'fiscal.labels.municipality',
    );
    expect(addressLineLabelKey('DO', 'state')).toBe('fiscal.labels.province');
    expect(addressLineLabelKey('BR', 'address')).toBe(
      'addresses.lines.address',
    );
    expect(addressLineLabelKey('ES', 'district')).toBe(
      'addresses.lines.district',
    );
    expect(addressLineLabelKey(null, 'country')).toBe(
      'addresses.lines.country',
    );
  });

  it('refuses a country that is not an ISO 3166-1 code, and takes one in other letters', () => {
    expect(problems('Brasil', {})).toEqual([
      { line: 'country', reason: 'unknown_country' },
    ]);
    expect(problems('ZZ', {})).toEqual([
      { line: 'country', reason: 'unknown_country' },
    ]);
    expect(problems('br', { localityCode: '3550308' })).toEqual([]);
    expect(problems(null, { address: 'Somewhere' })).toEqual([]);
  });

  it('answers a locality and a division’s localities from the country’s catalogue only', () => {
    expect(localityOf('BR', '5300108')).toEqual({
      code: '5300108',
      name: 'Brasília',
      division: 'DF',
    });
    expect(localityOf('DO', '5300108')).toBeNull();
    expect(localitiesOf('BR', 'DF')).toEqual([
      { code: '5300108', name: 'Brasília', division: 'DF' },
    ]);
    expect(localitiesOf('DO', '01')).toEqual([]);
  });
});
