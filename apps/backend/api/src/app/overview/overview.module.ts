import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { OverviewController } from './overview.controller';
import { OverviewFiguresService } from './overview-figures.service';
import { RecentActivityService } from './recent-activity.service';
import { UpcomingEventsService } from './upcoming-events.service';

/** The home page: what happened, what falls due and how much, for the person who opens it. */
@Module({
  imports: [AuthModule, DashboardModule],
  controllers: [OverviewController],
  providers: [RecentActivityService, UpcomingEventsService, OverviewFiguresService],
})
export class OverviewModule {}
