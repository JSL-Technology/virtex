import { Module } from '@nestjs/common';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';
import { MarketWaitlistEntry } from './market-waitlist.entity';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/** Legal pages' server side and the not-yet-served-market waitlist (QA C-08, A-13). */
@Module({
  imports: [TenantDataModule.forFeature([MarketWaitlistEntry])],
  controllers: [LegalController],
  providers: [LegalService],
})
export class LegalModule {}
