// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { AdministrativeDivision, MarketProfile } from '../contracts';
import { brazilianStates } from './profile/localities';

/**
 * IBGE unidades federativas. The UF is what an NF-e carries, and it decides the ICMS regime,
 * so free text here is not a smaller problem than a missing field. From the IBGE's own catalogue
 * (`profile/localities.ts`), in the order a reader looks for one; the list used to be typed here.
 */
const DIVISIONS: readonly AdministrativeDivision[] = brazilianStates()
  .map((state) => ({ code: state.abbreviation, name: state.name }))
  .sort((a, b) => new Intl.Collator('pt-BR', { sensitivity: 'base' }).compare(a.name, b.name));

/** Brazil: who the market is. */
export const profile: MarketProfile = {
  name: 'Brasil',
  currency: 'BRL',
  locale: 'pt-BR',
  booksLanguage: 'pt',
  timeZone: 'America/Sao_Paulo',
  callingCode: '55',
  fiscalAuthority: 'Receita Federal',
  address: {
    divisionLabel: 'Estado',
    divisionLabelKey: 'fiscal.labels.state',
    divisions: DIVISIONS,
    postalCodeLabel: 'CEP',
    postalCodePattern: '^\\d{5}-?\\d{3}$',
    postalCodeRequired: true,
  },
  formats: { date: 'dd/MM/yyyy', thousandSeparator: '.', decimalSeparator: ',' },
  examples: { city: 'São Paulo', postalCode: '01310-100', phone: '(11) 5555-0123' },
  marketStatus: 'available',
};
