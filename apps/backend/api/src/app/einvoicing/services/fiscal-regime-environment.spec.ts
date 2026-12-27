import { FiscalEnvironment } from '@virtex/shared/types';
import { FiscalRegimeSettingsService } from './fiscal-regime-settings.service';
import { FiscalRegimeSettings } from '../entities/fiscal-regime-settings.entity';

/**
 * The environment card's view (audit 2026-12-13, F-01 and A-04): the environment the company is in,
 * the ones its market offers and what each of those cannot do — the DGII's CerteCF publishes no
 * receiver directory, so a Dominican company certifying there is told its e-CF reach no buyer.
 */
describe('FiscalRegimeSettingsService.environmentView', () => {
  const serviceFor = (country: string, saved: Partial<FiscalRegimeSettings> | null) => {
    const organizations = { findOne: jest.fn().mockResolvedValue({ id: 'org-1', country }) };
    const settings = { findOne: jest.fn().mockResolvedValue(saved) };
    return new FiscalRegimeSettingsService(
      settings as never,
      {} as never,
      organizations as never,
      {} as never,
      {} as never,
    );
  };

  it('tells a Dominican company in certification that nothing is delivered to buyers there', async () => {
    const view = await serviceFor('do', { environment: FiscalEnvironment.CERTIFICATION }).environmentView('org-1');
    expect(view).toEqual({
      environment: 'CERTIFICATION',
      offered: ['TEST', 'CERTIFICATION', 'PRODUCTION'],
      limitations: { TEST: [], CERTIFICATION: ['einvoicing.do.certification_no_directory'], PRODUCTION: [] },
    });
  });

  it('starts in certification when nothing was saved, and reports no limitation elsewhere', async () => {
    const view = await serviceFor('MX', null).environmentView('org-1');
    expect(view).toEqual({
      environment: 'CERTIFICATION',
      offered: ['CERTIFICATION', 'PRODUCTION'],
      limitations: { CERTIFICATION: [], PRODUCTION: [] },
    });
  });

  it('offers nothing in a market whose regime the product does not operate', async () => {
    const view = await serviceFor('US', null).environmentView('org-1');
    expect(view.offered).toEqual([]);
    expect(view.limitations).toEqual({});
  });
});
