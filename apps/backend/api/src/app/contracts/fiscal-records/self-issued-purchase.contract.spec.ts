import { SelfIssuedPurchaseIssuer, SelfIssuedPurchaseRegistry, SelfIssuedPurchaseSource } from './self-issued-purchase.contract';

/** The meeting point of Purchasing and electronic invoicing for the documents a buyer issues (QA-01). */
describe('SelfIssuedPurchaseRegistry', () => {
  const issuer = {} as SelfIssuedPurchaseIssuer;
  const source: SelfIssuedPurchaseSource = { sourceName: 'vendor_bill', read: async () => null, restateCounterparty: async () => undefined };

  it('refuses to issue with no issuer registered, rather than post a purchase whose document nobody issued', () => {
    const registry = new SelfIssuedPurchaseRegistry();
    expect(registry.optionalIssuer()).toBeNull();
    expect(() => registry.requireIssuer()).toThrow(expect.objectContaining({ messageKey: 'einvoicing.self_issued_purchase_issuer_unavailable' }));
    registry.registerIssuer(issuer);
    expect(registry.requireIssuer()).toBe(issuer);
  });

  it('answers for a registered source only, and never takes a second under the same name', () => {
    const registry = new SelfIssuedPurchaseRegistry();
    expect(() => registry.requireSource('vendor_bill')).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.self_issued_purchase_source_unavailable', params: { source: 'vendor_bill' } }),
    );
    registry.registerSource(source);
    registry.registerSource(source);
    expect(registry.requireSource('vendor_bill')).toBe(source);
    expect(() => registry.registerSource({ ...source })).toThrow();
    expect(() => registry.registerIssuer(issuer)).not.toThrow();
    expect(() => registry.registerIssuer({} as SelfIssuedPurchaseIssuer)).toThrow();
  });
});
