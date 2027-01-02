import { Module } from '@nestjs/common';
import { BiService } from './bi.service';
import { TimeDimension } from './entities/time-dimension.entity';
import { SalesCubeView } from './entities/sales-cube-view.entity';
import { BiController } from './bi.controller';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [TenantDataModule.forFeature([TimeDimension, SalesCubeView])],
  providers: [BiService],
  exports: [BiService],
  controllers: [BiController],
})
export class BiModule {}
