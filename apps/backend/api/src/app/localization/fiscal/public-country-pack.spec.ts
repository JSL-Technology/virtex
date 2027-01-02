import { publicCountryPack } from './public-country-pack';

/** What the browser reads about the tenant's market: the capabilities and profile facts, never the seeds. */
describe('public country pack', () => {
  it('publishes the capabilities and the profile facts, not the seeds', () => {
    const pack = publicCountryPack('US');
    expect(pack.fiscalAuthority).toBe('IRS');
    expect(pack.divisions.map((division) => division.code)).toContain('TX');
    expect(pack.withholding.applies).toBe(false);
    expect(pack.paymentMethods).toEqual({ catalogue: 'EDITABLE', authority: null });
    expect(JSON.stringify(pack)).not.toContain('FICA');
  });

  it('offers the documents the company issues itself for a purchase, where the authority has them (QA-01)', () => {
    expect(publicCountryPack('DO').purchases.selfIssuedDocuments).toEqual([
      { code: 'E41', labelKey: 'fiscal.do.E41', counterparty: 'UNREGISTERED', carriesConsumptionTax: true },
      { code: 'E43', labelKey: 'fiscal.do.E43', counterparty: 'NONE', carriesConsumptionTax: false },
      { code: 'E47', labelKey: 'fiscal.do.E47', counterparty: 'FOREIGN', carriesConsumptionTax: false },
    ]);
    expect(publicCountryPack('US').purchases.selfIssuedDocuments).toEqual([]);
  });

  it('offers the tax regimes a customer or a supplier may be under, where the market has any (R-11)', () => {
    expect(publicCountryPack('DO').withholding.partyTaxRegimes).toEqual([
      { code: 'RST', label: expect.any(String), labelKey: 'localization.do.party_tax_regime.rst' },
    ]);
    expect(publicCountryPack('MX').withholding.partyTaxRegimes).toEqual([]);
    expect(publicCountryPack('ES').withholding.partyTaxRegimes).toEqual([]);
  });

  it('names the locality line, and keeps the authority’s catalogue of localities on the server (F-53a)', () => {
    // Brazil's município is judged by the IBGE's catalogue: the pack states what the line is
    // called, as the shared contract declares it, and nothing of the catalogue itself.
    expect(publicCountryPack('BR').locality).toEqual({ label: 'Município', labelKey: 'fiscal.labels.municipality' });
    expect(JSON.parse(JSON.stringify(publicCountryPack('BR'))).locality).toEqual({ label: 'Município', labelKey: 'fiscal.labels.municipality' });
    expect(publicCountryPack('CL').locality).toEqual({ label: 'Comuna', labelKey: 'fiscal.labels.commune' });
    expect(publicCountryPack('DO').locality).toBeNull();
  });

  it('answers a country the product is not sold in with the neutral market', () => {
    const pack = publicCountryPack('ES');
    expect(pack.countryCode).toBe('ES');
    expect(pack.fiscalAuthority).toBeNull();
    expect(pack.documents.fiscalNumbering).toBe(false);
    expect(pack.divisions).toEqual([]);
  });
});
