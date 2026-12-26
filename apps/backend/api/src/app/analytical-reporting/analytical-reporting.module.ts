import { Module } from '@nestjs/common';
import { AnalyticalReportingService } from './analytical-reporting.service';
import { AnalyticalReportingController } from './analytical-reporting.controller';
import { AuthModule } from '../auth/auth.module';
import { AnalyticalReportingCron } from './analytical-reporting.cron';

/**
 * The cube is `analytical_ledger_facts`, a table the database maintains and the application only
 * reads (`1790140800000-AnalyticalLedgerFacts`). It has no entity on purpose: TypeORM must never
 * consider it its own to synchronize or to write.
 */
@Module({
  imports: [AuthModule],
  controllers: [AnalyticalReportingController],
  providers: [AnalyticalReportingService, AnalyticalReportingCron],
})
export class AnalyticalReportingModule {}
