import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BudgetSettings } from './budget-settings.entity';
import { BudgetSettingsService } from './budget-settings.service';

/** The domain's own settings table and its service (ARQ-03, ADR-0038). */
@Module({
  imports: [TypeOrmModule.forFeature([BudgetSettings])],
  providers: [BudgetSettingsService],
  exports: [BudgetSettingsService],
})
export class BudgetSettingsModule {}
