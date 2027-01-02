import { Module } from '@nestjs/common';
import { Project } from './entities/project.entity';
import { ProjectTask } from './entities/project-task.entity';
import { Timesheet } from './entities/timesheet.entity';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { AuthModule } from '../auth/auth.module';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [
    TenantDataModule.forFeature([Project, ProjectTask, Timesheet]),
    AuthModule,
  ],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
