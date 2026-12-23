import { assertPartyTaxRegime } from './party-tax-regime.contract';

/** The tax regime recorded on a customer or a supplier (R-11): only one its market has. */
describe('the tax regime of a customer or a supplier', () => {
  it('is one of the market\'s, or none', () => {
    expect(() => assertPartyTaxRegime('DO', 'RST')).not.toThrow();
    for (const none of [null, undefined, '']) expect(() => assertPartyTaxRegime('DO', none)).not.toThrow();
  });

  it('refuses a code the market does not have, naming the ones it has', () => {
    const refusal = (country: string | null, code: string) => {
      try {
        assertPartyTaxRegime(country, code);
      } catch (error) {
        return error;
      }
      return null;
    };
    expect(refusal('DO', 'SIMPLIFICADO')).toMatchObject({
      status: 422,
      messageKey: 'localization.party_tax_regime_not_in_market',
      params: { code: 'SIMPLIFICADO', accepted: 'RST' },
    });
    expect(refusal('MX', 'RST')).toMatchObject({ params: { code: 'RST', accepted: '—' } });
    expect(refusal(null, 'RST')).toMatchObject({ messageKey: 'localization.party_tax_regime_not_in_market' });
  });
});
