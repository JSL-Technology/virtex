import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { StorageService } from './storage.service';
import { LocalStorageStrategy } from './strategies/local-storage.strategy';
import { S3StorageStrategy } from './strategies/s3-storage.strategy';
import { StorageLinks } from './storage-links';
import { StorageObjectsController } from './storage-objects.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StoragePendingDeletion } from './entities/storage-pending-deletion.entity';
import { StorageReclaimer } from './storage-reclaimer.service';

/**
 * One driver, chosen from the validated configuration.
 *
 * The provider used to be picked with `process.env.STORAGE_DRIVER === 's3'` while the module was
 * being declared: the raw variable, not the validated one, so a default the schema supplies (`s3`,
 * outside development) would never have been seen — the process would have written to its own disk
 * while the configuration said S3. Both strategies were also registered as providers in their own
 * right, so both were built at boot whatever the driver: the local one created its directory and the
 * S3 one a client, with whatever credentials were lying around.
 */
@Global()
@Module({
  imports: [ConfigModule, TypeOrmModule.forFeature([StoragePendingDeletion])],
  controllers: [StorageObjectsController],
  providers: [
    {
      provide: StorageService,
      inject: [ConfigService],
      useFactory: (config: ConfigService): StorageService =>
        config.get<string>('STORAGE_DRIVER') === 's3' ? new S3StorageStrategy(config) : new LocalStorageStrategy(config),
    },
    StorageLinks,
    StorageReclaimer,
  ],
  exports: [StorageService, StorageLinks, StorageReclaimer],
})
export class StorageModule {}
