import { EntityManager } from 'typeorm';
import { RatesInForce, TaxCalculation } from '../../contracts/tax-calculation/tax-calculation.contract';
import { TaxCalculationService } from '../tax-calculation.service';

/**
 * The tax engine for a suite that builds its services by hand (ARQ-05): the real one, reading the
 * company's catalogue and its country's table from the database the suite runs against.
 */
export function taxCalculationFor(): TaxCalculation {
  return new TaxCalculationService();
}

/**
 * The real engine for a suite without a database: every computation is the engine's, and only the
 * rates in force are fixed — what a company's catalogue and its country's table would have
 * answered. Not a stub that agrees with anything.
 */
export function taxCalculationAt(rates: Partial<RatesInForce> & { tenantTaxRates: number[] }): TaxCalculation {
  return new (class extends TaxCalculationService {
    override async ratesOn(_manager: EntityManager, _organizationId: string, date: string): Promise<RatesInForce> {
      return { countryCode: null, statutoryTaxRates: null, taxDate: date, ...rates };
    }
  })();
}
