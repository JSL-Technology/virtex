import { productBearsExcise } from './sellable-product.contract';

/** A till charges the consumption tax only, so a product bearing an excise is invoiced (N-03). */
describe('productBearsExcise', () => {
  const plain = { exciseRate: 0, exciseTaxId: null, fiscalCodes: null };

  it('is false for a product with no excise of any kind', () => {
    expect(productBearsExcise(plain, 'DO')).toBe(false);
  });

  it('is true for an excise of the tenant: a rate or a fixed tax', () => {
    expect(productBearsExcise({ ...plain, exciseRate: 0.1 }, 'DO')).toBe(true);
    expect(productBearsExcise({ ...plain, exciseTaxId: 'tax-1' }, 'US')).toBe(true);
  });

  it('is true for a Dominican product that names an ISC code, and only in that market', () => {
    const codes = { iscAdValoremCode: '023', iscSpecificCode: '006' };
    expect(productBearsExcise({ ...plain, fiscalCodes: codes }, 'DO')).toBe(true);
    expect(productBearsExcise({ ...plain, fiscalCodes: codes }, 'MX')).toBe(false);
    expect(productBearsExcise({ ...plain, fiscalCodes: { claveProdServ: '01010101' } }, 'DO')).toBe(false);
  });
});
