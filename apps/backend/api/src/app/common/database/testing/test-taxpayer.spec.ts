import { validateTaxId } from '../../../markets';
import { uniqueTestTaxId } from './test-taxpayer';
import { uniqueTestTaxId as drawnOutsideJest } from './test-tax-identifier';

describe('uniqueTestTaxId', () => {
  it.each(['DO', 'CO', 'CL', 'PE', 'BR', 'MX', 'AR', 'US'])(
    'draws company identifiers %s accepts, and different ones',
    (country) => {
      const drawn = Array.from({ length: 200 }, () => uniqueTestTaxId(country));
      for (const taxId of drawn)
        expect(validateTaxId(country, taxId, 'company')).toBe(true);
      expect(new Set(drawn).size).toBeGreaterThan(195);
    },
  );

  it('is the same draw the verification probes take, from a module that needs no jest (F-43)', () => {
    expect(drawnOutsideJest).toBe(uniqueTestTaxId);
  });

  it('refuses a market it has no shape for, rather than drawing an identifier its authority would refuse', () => {
    expect(() => uniqueTestTaxId('FR')).toThrow(
      'no company identifier shape for FR',
    );
  });
});
