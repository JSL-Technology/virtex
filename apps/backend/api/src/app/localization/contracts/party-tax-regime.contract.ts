import { UnprocessableEntityError } from '../../i18n/localized.exception';
import { isPartyTaxRegime, partyTaxRegimesFor } from '../../markets';

/**
 * A customer's or a supplier's tax regime of its own, as its market lists them: a code nobody
 * recognises would be kept and withhold nothing, which is what recording it was meant to prevent.
 */
export function assertPartyTaxRegime(countryCode: string | null | undefined, taxRegime: string | null | undefined): void {
  if (!taxRegime || isPartyTaxRegime(countryCode, taxRegime)) return;
  throw new UnprocessableEntityError('localization.party_tax_regime_not_in_market', {
    code: taxRegime,
    accepted: partyTaxRegimesFor(countryCode).map((regime) => regime.code).join(', ') || '—',
  });
}
