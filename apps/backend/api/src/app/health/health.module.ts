import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MalwareScanningModule } from '../common/uploads/scanning/malware-scanning.module';
import { HealthController } from './health.controller';

@Module({
  // The queue is registered here rather than borrowed from `ChartOfAccountsModule`: a queue token
  // is only visible to the module that registers it, and importing a whole feature module to read
  // one job count pulls its providers into the health check's dependency graph. The scanner is the
  // process's own (a module's providers exist once), whose answer readiness reports.
  imports: [BullModule.registerQueue({ name: 'account-jobs' }), MalwareScanningModule],
  controllers: [HealthController],
})
export class HealthModule {}
