
import { Module } from '@nestjs/common';
import { TaxesService } from './taxes.service';
import { TaxesController } from './taxes.controller';
import { Tax } from './entities/tax.entity';
import { AuthModule } from '../auth/auth.module';
import { TaxCalculationService } from './tax-calculation.service';
import { TaxCalculation } from '../contracts/tax-calculation/tax-calculation.contract';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [
    TenantDataModule.forFeature([Tax]),
    AuthModule
  ],
  controllers: [TaxesController],
  // `TaxCalculation` is the engine every document is priced by (ARQ-05).
  providers: [TaxesService, TaxCalculationService, { provide: TaxCalculation, useExisting: TaxCalculationService }],
  exports: [TaxesService, TaxCalculation],
})
export class TaxesModule {}