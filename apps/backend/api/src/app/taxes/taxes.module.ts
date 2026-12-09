
import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TaxesService } from './taxes.service';
import { TaxesController } from './taxes.controller';
import { Tax } from './entities/tax.entity';
import { AuthModule } from '../auth/auth.module';
import { TaxCalculationService } from './tax-calculation.service';
import { TaxCalculation } from '../contracts/tax-calculation/tax-calculation.contract';

@Module({
  imports: [
    TypeOrmModule.forFeature([Tax]),
    forwardRef(() => AuthModule)
  ],
  controllers: [TaxesController],
  // `TaxCalculation` is the engine every document is priced by (ARQ-05).
  providers: [TaxesService, TaxCalculationService, { provide: TaxCalculation, useExisting: TaxCalculationService }],
  exports: [TaxesService, TaxCalculation],
})
export class TaxesModule {}