import { DataSource } from 'typeorm';
import { ExchangeRateResolver } from './exchange-rate-resolver.service';
import { DomainSettingsRegistry } from '../contracts/settings/domain-settings.contract';
import { LedgerFxPolicy, LedgerSettingsService } from '../accounting/settings/ledger-settings.service';

/**
 * Build an {@link ExchangeRateResolver} for an integration spec from a raw DataSource.
 *
 * The resolver depends on the tenant's FX policy port, answered in production by the ledger's
 * settings (`LedgerSettingsModule`, ARQ-03). Every DB-backed spec builds the resolver through this
 * one factory, so the next dependency added to the resolver is a one-line change here, not a
 * suite-wide break.
 */
export function testExchangeRateResolver(dataSource: DataSource): ExchangeRateResolver {
  return new ExchangeRateResolver(
    dataSource,
    new LedgerFxPolicy(new LedgerSettingsService(dataSource, new DomainSettingsRegistry())),
  );
}
