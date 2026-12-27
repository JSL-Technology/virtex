import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { UploadsModule } from '../common/uploads/uploads.module';
import { IssuerStandingPort, OfflineTaxpayersPort, TaxpayerChecks, TaxpayerRegistry } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { CounterpartReviewService } from './counterpart-review.service';
import { CounterpartWatchService } from './counterpart-watch.service';
import { TaxpayerCheck } from './entities/taxpayer-check.entity';
import { TaxpayerRegistryActivity } from './entities/taxpayer-registry-activity.entity';
import { TaxpayerRegistryCorrection } from './entities/taxpayer-registry-correction.entity';
import { TaxpayerRegistryEntry } from './entities/taxpayer-registry-entry.entity';
import { TaxpayerRegistryHistory } from './entities/taxpayer-registry-history.entity';
import { TaxpayerRegistrySettings } from './entities/taxpayer-registry-settings.entity';
import { TaxpayerRegistrySource } from './entities/taxpayer-registry-source.entity';
import { TaxpayerRegistryVersion } from './entities/taxpayer-registry-version.entity';
import { IssuerStandingService } from './issuer-standing.service';
import { ListedNumbersService } from './listed-numbers.service';
import { OfflineTaxpayersService } from './offline-taxpayers.service';
import { RegistryCollectorService } from './registry-collector.service';
import { RegistryLoadingService, TAXPAYER_REGISTRY_QUEUE } from './registry-loading.service';
import { RegistryOperationsService } from './registry-operations.service';
import { RegistryStore } from './registry-store';
import { RegistryUpkeepService } from './registry-upkeep.service';
import { TaxpayerChecksService } from './taxpayer-checks.service';
import { TaxpayerRegistriesController } from './taxpayer-registries.controller';
import { TaxpayerRegistryProcessor } from './taxpayer-registry.processor';
import { TaxpayerRegistryService } from './taxpayer-registry.service';
import { IssuerStandingController, TaxpayersController } from './taxpayers.controller';

/**
 * The registry of taxpayers each market's authority publishes (ADR-0034): received, compared, put in
 * force and asked, the same for every market. A market that publishes one declares how it is read
 * (`markets/<cc>/identity.ts`, `taxpayerRegistry`) and nothing here changes.
 *
 * Global because what it offers are the contracts of `contracts/taxpayer-registry`, which
 * registration, sales, purchasing, payroll and electronic invoicing ask for by name without knowing
 * who answers.
 */
@Global()
@Module({
  imports: [
    // `RequireStepUp` applies a guard that needs the `JwtService` `AuthModule` exports.
    AuthModule,
    // The collector judges what it downloads as a person's upload is judged.
    UploadsModule,
    TypeOrmModule.forFeature([
      TaxpayerRegistrySettings,
      TaxpayerRegistryVersion,
      TaxpayerRegistrySource,
      TaxpayerRegistryActivity,
      TaxpayerRegistryEntry,
      TaxpayerRegistryHistory,
      TaxpayerRegistryCorrection,
      TaxpayerCheck,
    ]),
    BullModule.registerQueue({ name: TAXPAYER_REGISTRY_QUEUE }),
  ],
  controllers: [TaxpayerRegistriesController, TaxpayersController, IssuerStandingController],
  providers: [
    TaxpayerRegistryService,
    TaxpayerChecksService,
    IssuerStandingService,
    { provide: TaxpayerRegistry, useExisting: TaxpayerRegistryService },
    { provide: TaxpayerChecks, useExisting: TaxpayerChecksService },
    { provide: IssuerStandingPort, useExisting: IssuerStandingService },
    { provide: OfflineTaxpayersPort, useClass: OfflineTaxpayersService },
    RegistryStore,
    RegistryLoadingService,
    RegistryOperationsService,
    RegistryUpkeepService,
    RegistryCollectorService,
    ListedNumbersService,
    CounterpartWatchService,
    CounterpartReviewService,
    TaxpayerRegistryProcessor,
  ],
  exports: [TaxpayerRegistry, TaxpayerChecks, IssuerStandingPort, OfflineTaxpayersPort],
})
export class TaxpayerRegistryModule {}
