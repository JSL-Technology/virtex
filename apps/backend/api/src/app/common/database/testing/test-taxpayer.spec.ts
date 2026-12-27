import { validateTaxId } from '../../../markets';
import { uniqueTestTaxId } from './test-taxpayer';

describe('uniqueTestTaxId', () => {
  it.each(['DO', 'CO', 'CL', 'PE', 'BR', 'MX'])(
    'draws company identifiers %s accepts, and different ones',
    (country) => {
      const drawn = Array.from({ length: 200 }, () => uniqueTestTaxId(country));
      for (const taxId of drawn)
        expect(validateTaxId(country, taxId, 'company')).toBe(true);
      expect(new Set(drawn).size).toBeGreaterThan(195);
    },
  );

  it('refuses a market it has no shape for, rather than drawing an identifier its authority would refuse', () => {
    expect(() => uniqueTestTaxId('FR')).toThrow(
      'no company identifier shape for FR',
    );
  });
});
