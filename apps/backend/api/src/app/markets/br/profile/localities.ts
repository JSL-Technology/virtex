import type { MarketLocalityCatalogue } from '../../contracts';
import catalogue from './ibge-localities.json';

/**
 * Brazil's states and municipalities as the IBGE codes them, from the IBGE's own API de Localidades
 * (`docs/fiscal/br-brasil/04-tabelas/`, rows TAB-03 and TAB-04 of its register). The catalogue is
 * generated from those files and checked against them (`npm run verify:market-catalogues`): nothing
 * here is typed by hand.
 *
 * The NF-e names a place only by these codes: `cUF` is the state's, `cMun` and `cMunFG` a
 * municipality's, and `xMun` its name as the IBGE writes it.
 */

/** A unidade federativa. */
export interface BrazilianState {
  /** The IBGE's two-digit code: what `cUF` carries. */
  readonly ibgeCode: string;
  /** The two letters an address and `UF` carry. */
  readonly abbreviation: string;
  readonly name: string;
}

/** A município. */
export interface BrazilianMunicipality {
  /** The IBGE's seven-digit code, whose first two digits are its state's. */
  readonly code: string;
  readonly name: string;
  readonly state: BrazilianState;
}

const STATES: readonly BrazilianState[] = catalogue.states.map(
  ([ibgeCode, abbreviation, name]) => ({
    ibgeCode,
    abbreviation,
    name,
  }),
);
const STATE_BY_ABBREVIATION = new Map(
  STATES.map((state) => [state.abbreviation, state]),
);
const STATE_BY_IBGE_CODE = new Map(
  STATES.map((state) => [state.ibgeCode, state]),
);

/** Built on first use: most processes never look a municipality up. */
let municipalities: {
  byCode: Map<string, BrazilianMunicipality>;
  byState: Map<string, BrazilianMunicipality[]>;
} | null = null;

const NAME_ORDER = new Intl.Collator('pt-BR', { sensitivity: 'base' });

function index(): NonNullable<typeof municipalities> {
  if (municipalities) return municipalities;
  const byCode = new Map<string, BrazilianMunicipality>();
  const byState = new Map<string, BrazilianMunicipality[]>();
  for (const [code, name] of catalogue.municipalities) {
    const state = STATE_BY_IBGE_CODE.get(code.slice(0, 2));
    // The generator refuses a municipality whose code does not begin with a state's; a catalogue
    // that holds one was not generated, and answering from it would name a place that is not there.
    if (!state)
      throw new Error(
        `markets/br: municipality ${code} names no state of the catalogue`,
      );
    const municipality = { code, name, state };
    byCode.set(code, municipality);
    const list = byState.get(state.abbreviation) ?? [];
    list.push(municipality);
    byState.set(state.abbreviation, list);
  }
  for (const list of byState.values())
    list.sort((a, b) => NAME_ORDER.compare(a.name, b.name));
  municipalities = { byCode, byState };
  return municipalities;
}

/** Every state, in the IBGE's code order. */
export function brazilianStates(): readonly BrazilianState[] {
  return STATES;
}

/** The state an address names by its two letters, or null where there is none by them. */
export function brazilianState(
  abbreviation: string | null | undefined,
): BrazilianState | null {
  return (abbreviation && STATE_BY_ABBREVIATION.get(abbreviation)) || null;
}

/** The municipality of an IBGE code, or null where the IBGE has none by it. */
export function brazilianMunicipality(
  code: string | null | undefined,
): BrazilianMunicipality | null {
  return (code && index().byCode.get(code)) || null;
}

/** A state's municipalities, by name as a reader looks for one; none for a state that is not there. */
export function municipalitiesOf(
  abbreviation: string,
): readonly BrazilianMunicipality[] {
  return index().byState.get(abbreviation) ?? [];
}

/** Where the catalogue comes from, as the generator recorded it. */
export const IBGE_SOURCES = catalogue.sources;

/**
 * The municipalities as the market's address names them (`MarketAddressModel.locality.catalogue`):
 * by the IBGE's code, with its name and its state's two letters.
 */
export const IBGE_MUNICIPALITIES: MarketLocalityCatalogue = {
  authority: 'IBGE',
  codePattern: '^[0-9]{7}$',
  divisionByPrefix: Object.freeze(
    Object.fromEntries(STATES.map((state) => [state.ibgeCode, state.abbreviation])),
  ),
  byCode(code) {
    const found = brazilianMunicipality(code);
    return found
      ? { code: found.code, name: found.name, division: found.state.abbreviation }
      : null;
  },
  of(division) {
    return municipalitiesOf(division).map((found) => ({
      code: found.code,
      name: found.name,
      division: found.state.abbreviation,
    }));
  },
};
