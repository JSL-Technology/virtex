import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { CurrenciesService } from './currencies.service';
import { CurrencySeederService } from './currency-seeder.service';
import { CurrenciesController } from './currencies.controller';
import { Currency } from './entities/currency.entity';
import { TenantExchangeRate } from './entities/tenant-exchange-rate.entity';
import { ExchangeRate } from './entities/exchange-rate.entity';
import { ExchangeRatesService } from './exchange-rates.service';
import { ExchangeRatesController } from './exchange-rates.controller';
import { ExchangeRateResolver } from './exchange-rate-resolver.service';
import { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import { XeRatesProvider } from './xe-rates.provider';
import { PriceIndexValue } from './entities/price-index-value.entity';
import { TenantPriceIndexValue } from './entities/tenant-price-index-value.entity';
import { PriceIndicesService } from './price-indices.service';
import { PriceIndicesController } from './price-indices.controller';
import { PriceIndexValuesDataTransferProvider } from './price-index-values-data-transfer.provider';
import { ExchangeRateFeedState } from './entities/exchange-rate-feed.entity';
import { ExchangeRateFeedRun } from './entities/exchange-rate-feed-run.entity';
import { ExchangeRateFeedsController } from './exchange-rate-feeds.controller';
import { OfficialRatesTransport } from './official-rates.transport';
import { OFFICIAL_RATE_FEED_REGISTRY, OfficialRatesService } from './official-rates.service';
import { OFFICIAL_RATE_FEEDS } from '../markets';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

// CurrencyRevaluationService moved to accounting/services/ — it belongs to the accounting
// domain and now injects AccountingPostingPort instead of JournalEntriesService.
// AccountingModule provides and exports it from there.

@Module({
  // `ChartOfAccountsModule` was imported here behind a `forwardRef`, and the comment explaining
  // the `forwardRef` described the cycle that the import itself created: currencies is platform,
  // chart-of-accounts is the ledger, and nothing in this folder used a single provider from it —
  // `CurrencyRevaluationService` had already moved to `accounting/`, which is where it belongs.
  // Removing the import removed the cycle and the workaround together.
  imports: [
    TenantDataModule.forFeature([
      Currency,
      ExchangeRate,
      TenantExchangeRate,
      PriceIndexValue,
      TenantPriceIndexValue,
      ExchangeRateFeedState,
      ExchangeRateFeedRun,
    ]),
    HttpModule,
  ],
  controllers: [CurrenciesController, ExchangeRatesController, PriceIndicesController, ExchangeRateFeedsController],
  providers: [
    ExchangeRateResolver,
    // The rates every other module converts with, through the contract they speak — never the
    // class that answers it (contracts/exchange-rates).
    { provide: ExchangeRates, useExisting: ExchangeRateResolver },
    XeRatesProvider,
    CurrenciesService,
    CurrencySeederService,
    ExchangeRatesService,
    // General price indices for restating statements (IAS 29): reference data beside the rates.
    PriceIndicesService,
    PriceIndexValuesDataTransferProvider,
    // Each market's official rate, read from its publisher (FINB-03).
    OfficialRatesTransport,
    OfficialRatesService,
    { provide: OFFICIAL_RATE_FEED_REGISTRY, useValue: OFFICIAL_RATE_FEEDS },
  ],
  exports: [ExchangeRates, XeRatesProvider, CurrencySeederService, PriceIndicesService],
})
export class CurrenciesModule {}