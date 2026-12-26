import { Module } from '@nestjs/common';
import { DocumentNode } from './entities/document-node.entity';
import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';
import { AuthModule } from '../auth/auth.module';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  // StorageModule is @Global, so `StorageService` is injectable without importing it here.
  imports: [TenantDataModule.forFeature([DocumentNode]), AuthModule],
  controllers: [DocumentsController],
  providers: [DocumentsService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
