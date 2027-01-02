
import { Module } from '@nestjs/common';
import { UnitOfMeasure } from './entities/unit-of-measure.entity';
import { TenantUnitOfMeasure } from './entities/tenant-unit-of-measure.entity';
import { UnitsOfMeasureService } from './units-of-measure.service';
import { UnitsOfMeasureController } from './units-of-measure.controller';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [TenantDataModule.forFeature([UnitOfMeasure, TenantUnitOfMeasure])],
  providers: [UnitsOfMeasureService],
  controllers: [UnitsOfMeasureController],
})
export class UnitsOfMeasureModule {}