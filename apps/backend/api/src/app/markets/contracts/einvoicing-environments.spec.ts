import { knownMarket } from '..';
import { marketEnvironments } from './einvoicing';

/**
 * The authority environments a market offers (audit 2026-12-13, F-01): the DGII runs a
 * pre-certification environment (TesteCF) apart from certification (CerteCF) and production, so a
 * Dominican company can test without touching the certification set; other markets offer the two
 * they have, and a market whose regime the product does not operate offers none.
 */
describe('marketEnvironments', () => {
  it('offers TesteCF, CerteCF and production in the Dominican Republic, safest first', () => {
    expect(marketEnvironments(knownMarket('DO')?.einvoicing)).toEqual(['TEST', 'CERTIFICATION', 'PRODUCTION']);
  });

  it('offers certification and production where the authority has no pre-certification', () => {
    expect(marketEnvironments(knownMarket('MX')?.einvoicing)).toEqual(['CERTIFICATION', 'PRODUCTION']);
  });

  it('offers none where the product operates no regime', () => {
    expect(marketEnvironments(knownMarket('US')?.einvoicing)).toEqual([]);
    expect(marketEnvironments(undefined)).toEqual([]);
  });
});
