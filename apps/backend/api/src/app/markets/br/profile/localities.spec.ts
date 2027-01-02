import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { profile } from '../profile';
import {
  brazilianMunicipality,
  brazilianState,
  brazilianStates,
  IBGE_SOURCES,
  municipalitiesOf,
} from './localities';

const REPOSITORY = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
);

/**
 * Brazil's places as the IBGE codes them: the states and municipalities an NF-e names by code
 * (`cUF`, `cMun`, `cMunFG`) and by the IBGE's name (`xMun`), read from the catalogue generated from
 * the IBGE's own files.
 */
describe('markets/br — the IBGE catalogue of states and municipalities', () => {
  it('is built from the official files its register lists, as they are on disk', () => {
    for (const source of Object.values(IBGE_SOURCES)) {
      const bytes = readFileSync(join(REPOSITORY, source.file));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(
        source.sha256,
      );
    }
  });

  it('knows the 27 unidades federativas by their two letters, with their IBGE code', () => {
    expect(brazilianStates()).toHaveLength(27);
    expect(brazilianState('SP')).toEqual({
      ibgeCode: '35',
      abbreviation: 'SP',
      name: 'São Paulo',
    });
    expect(brazilianState('DF')).toMatchObject({ ibgeCode: '53' });
    // Two letters that are no state, and a state written otherwise, are not guessed at.
    expect(brazilianState('XX')).toBeNull();
    expect(brazilianState('sp')).toBeNull();
    expect(brazilianState(null)).toBeNull();
  });

  it('finds a municipality by its seven-digit code, with its state', () => {
    expect(brazilianMunicipality('3550308')).toEqual({
      code: '3550308',
      name: 'São Paulo',
      state: { ibgeCode: '35', abbreviation: 'SP', name: 'São Paulo' },
    });
    expect(brazilianMunicipality('5300108')).toMatchObject({
      name: 'Brasília',
      state: { abbreviation: 'DF' },
    });
    // Created in 2025, after the micro-regions: its state comes from its immediate region.
    expect(brazilianMunicipality('5101837')).toMatchObject({
      name: 'Boa Esperança do Norte',
      state: { abbreviation: 'MT' },
    });
    expect(brazilianMunicipality('355030')).toBeNull();
    expect(brazilianMunicipality('9999999')).toBeNull();
    expect(brazilianMunicipality(undefined)).toBeNull();
  });

  it('lists a state’s municipalities by name, each of them its own', () => {
    const paulistas = municipalitiesOf('SP');
    expect(paulistas).toHaveLength(645);
    expect(
      paulistas.every(
        (municipality) =>
          municipality.code.startsWith('35') &&
          municipality.state.abbreviation === 'SP',
      ),
    ).toBe(true);
    expect(paulistas[0].name).toBe('Adamantina');
    const names = paulistas.map((municipality) => municipality.name);
    expect(names).toEqual(
      [...names].sort(
        new Intl.Collator('pt-BR', { sensitivity: 'base' }).compare,
      ),
    );
    expect(municipalitiesOf('XX')).toEqual([]);

    const total = brazilianStates().reduce(
      (sum, state) => sum + municipalitiesOf(state.abbreviation).length,
      0,
    );
    expect(total).toBe(5571);
  });

  it('gives the market its states from the catalogue, by name', () => {
    expect(profile.address.divisions).toHaveLength(27);
    expect(profile.address.divisions?.[0]).toEqual({
      code: 'AC',
      name: 'Acre',
    });
    expect(
      profile.address.divisions?.find((division) => division.code === 'AP')
        ?.name,
    ).toBe('Amapá');
  });
});
