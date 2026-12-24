import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { CompanyDeliveryService } from './company-delivery.service';
import { PublishedDataConfirmation } from './entities/published-data-confirmation.entity';
import { PublishedDataDelivery } from './entities/published-data-delivery.entity';
import { PublishedDataRollout } from './entities/published-data-rollout.entity';
import { PublishedDataVersion } from './entities/published-data-version.entity';
import { PublishedDataWatch } from './entities/published-data-watch.entity';
import { PublicationWatchService } from './publication-watch.service';
import { PublishedDataCatalogue } from './published-data.catalogue';
import { PublishedDataController } from './published-data.controller';
import { PublishedDataMemory } from './published-data.memory';
import { PublishedDataOperations } from './published-data.operations';
import { PublishedDataStore } from './published-data.store';

/**
 * The facts authorities publish —amounts, rates, holidays, deadlines, banks— by version: proposed by
 * one person, approved by another, in force for every company at once (ADR-0035).
 *
 * It knows no country and no business module. A market declares its datasets in
 * `markets/<cc>/publications.ts`; a module whose own tables hold them registers itself in
 * `contracts/published-data`.
 */
@Module({
  // `RequireStepUp` applies a guard that needs the `JwtService` `AuthModule` exports.
  imports: [AuthModule, TypeOrmModule.forFeature([PublishedDataVersion, PublishedDataConfirmation, PublishedDataWatch, PublishedDataRollout, PublishedDataDelivery])],
  controllers: [PublishedDataController],
  providers: [CompanyDeliveryService, PublishedDataCatalogue, PublishedDataStore, PublishedDataMemory, PublishedDataOperations, PublicationWatchService],
  exports: [CompanyDeliveryService, PublishedDataOperations, PublishedDataCatalogue],
})
export class PublishedDataModule {}
