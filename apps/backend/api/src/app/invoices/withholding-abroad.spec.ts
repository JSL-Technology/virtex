import { TaxpayerType } from '@virtex/shared/types';
import { WithholdingResolverService } from './services/withholding-resolver.service';

/**
 * Income tax withheld on a payment ABROAD, by what the payment is for (Código Tributario arts. 305,
 * 305-1, 305-2, 306, 308; Ley 30-26 arts. 20-22). Rates as the DGII publishes them: guía «Retenciones
 * ISR ITBIS», diciembre 2026, and its answers CA4790 and «casilla 24 del IR-17»
 * (`docs/fiscal/do-republica-dominicana/_fuentes`, W-16 to W-18).
 */
describe('withholding on a payment abroad (Dominican Republic)', () => {
  const dominican = {
    getRepository: () => ({
      findOne: jest.fn(async () => ({ id: 'org', country: 'DO' })),
      find: jest.fn(async () => []),
    }),
  } as never;

  const abroad = { id: 's1', taxpayerType: TaxpayerType.FOREIGN, country: 'US' };
  const resolve = (
    request: { documentDate: string; foreignConcept?: string | null; baseAmountInMarketCurrency?: number },
    supplier: { id: string; taxpayerType: TaxpayerType | null; country: string | null } = abroad,
  ) => new WithholdingResolverService().resolveForPurchase(dominican, 'org', supplier, 'SERVICES', request);

  it('withholds 27 % on a payment with no special rate, and nothing on the ITBIS', async () => {
    const resolved = await resolve({ documentDate: '2026-08-10', foreignConcept: 'GENERAL', baseAmountInMarketCurrency: 500_000 });
    expect(resolved).toMatchObject({ taxWithholdingRate: 0, incomeTaxWithholdingRate: 0.27, regimeCodes: ['DO-ISR-27-EXTERIOR'] });
  });

  it('withholds 30 % on a payment over RD$1,000 million in 2026-2028, and 27 % again after', async () => {
    const big = { foreignConcept: 'GENERAL', baseAmountInMarketCurrency: 1_000_000_000.01 };
    expect((await resolve({ documentDate: '2026-07-01', ...big })).regimeCodes).toEqual(['DO-ISR-30-EXTERIOR-MAYOR']);
    expect((await resolve({ documentDate: '2026-07-01', ...big })).incomeTaxWithholdingRate).toBe(0.3);
    // Exactly the threshold does not exceed it.
    expect((await resolve({ documentDate: '2026-07-01', foreignConcept: 'GENERAL', baseAmountInMarketCurrency: 1_000_000_000 })).incomeTaxWithholdingRate).toBe(0.27);
    expect((await resolve({ documentDate: '2026-06-30', ...big })).incomeTaxWithholdingRate).toBe(0.27);
    expect((await resolve({ documentDate: '2029-01-01', ...big })).incomeTaxWithholdingRate).toBe(0.27);
  });

  it('withholds royalties and digital services at 15 % from 01-07-2026, at 27 % before', async () => {
    for (const concept of ['ROYALTIES', 'DIGITAL']) {
      expect((await resolve({ documentDate: '2026-06-30', foreignConcept: concept })).incomeTaxWithholdingRate).toBe(0.27);
      const after = await resolve({ documentDate: '2026-07-01', foreignConcept: concept, baseAmountInMarketCurrency: 2_000_000_000 });
      // The 30 % is the general concept's: a 15 % concept keeps its own rate whatever the amount.
      expect(after).toMatchObject({ taxWithholdingRate: 0, incomeTaxWithholdingRate: 0.15, regimeCodes: [`DO-ISR-15-EXT-${concept}`] });
    }
  });

  it('withholds freight at 27 % of 10 %, dividends and interest at 10 %', async () => {
    expect((await resolve({ documentDate: '2026-08-10', foreignConcept: 'FREIGHT' })).incomeTaxWithholdingRate).toBe(0.027);
    expect((await resolve({ documentDate: '2026-08-10', foreignConcept: 'DIVIDENDS' })).incomeTaxWithholdingRate).toBe(0.1);
    expect((await resolve({ documentDate: '2026-08-10', foreignConcept: 'INTEREST' })).incomeTaxWithholdingRate).toBe(0.1);
  });

  it('withholds nothing when the bill says the payment is not subject, or does not say what it is for', async () => {
    const none = { taxWithholdingRate: 0, incomeTaxWithholdingRate: 0, regimeCodes: [], regimes: [] };
    expect(await resolve({ documentDate: '2026-08-10', foreignConcept: 'NOT_SUBJECT' })).toEqual(none);
    expect(await resolve({ documentDate: '2026-08-10' })).toEqual(none);
  });

  it('treats a supplier established abroad as one, whatever its classification', async () => {
    const resolved = await resolve(
      { documentDate: '2026-08-10', foreignConcept: 'GENERAL' },
      { id: 's2', taxpayerType: TaxpayerType.COMPANY, country: 'ES' },
    );
    expect(resolved.regimeCodes).toEqual(['DO-ISR-27-EXTERIOR']);
  });

  it('never applies a payment-abroad regime to a Dominican supplier', async () => {
    const resolved = await resolve(
      { documentDate: '2026-08-10', foreignConcept: 'GENERAL', baseAmountInMarketCurrency: 2_000_000_000 },
      { id: 's3', taxpayerType: TaxpayerType.COMPANY, country: 'DO' },
    );
    expect(resolved.regimeCodes.filter((code) => code.includes('EXT'))).toEqual([]);
  });
});
