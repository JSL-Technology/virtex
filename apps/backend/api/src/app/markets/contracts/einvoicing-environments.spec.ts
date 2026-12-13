import { knownMarket } from '..';
import { marketEnvironmentLimitations, marketEnvironments } from './einvoicing';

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

/**
 * What each offered environment cannot do (audit 2026-12-13, A-04): the DGII publishes no receiver
 * directory for CerteCF, so a company certifying there must be told its e-CF reach no buyer.
 */
describe('marketEnvironmentLimitations', () => {
  it('says the DGII certification environment has no receiver directory, and nothing of the others', () => {
    expect(marketEnvironmentLimitations(knownMarket('DO')?.einvoicing)).toEqual({
      TEST: [],
      CERTIFICATION: ['einvoicing.do.certification_no_directory'],
      PRODUCTION: [],
    });
  });

  it('lists every offered environment, without limitations where the market declares none', () => {
    expect(marketEnvironmentLimitations(knownMarket('MX')?.einvoicing)).toEqual({ CERTIFICATION: [], PRODUCTION: [] });
  });

  it('lists nothing where the product operates no regime', () => {
    expect(marketEnvironmentLimitations(knownMarket('US')?.einvoicing)).toEqual({});
    expect(marketEnvironmentLimitations(null)).toEqual({});
  });

  it('never reports a limitation of an environment the market does not offer', () => {
    expect(
      marketEnvironmentLimitations({
        channel: 'CERTIFICATE',
        environments: ['PRODUCTION'],
        environmentLimitations: { CERTIFICATION: ['einvoicing.do.certification_no_directory'] },
      }),
    ).toEqual({ PRODUCTION: [] });
  });
});
