import { Module } from '@nestjs/common';
import { ChangesModule } from '../changes/changes.module';
import { ForecastService } from '../forecast/forecast.service';
import { RescheduleService } from '../forecast/reschedule.service';
import { ScheduleController } from '../forecast/schedule.controller';
import { ProjectsModule } from '../projects/projects.module';
import { DashboardsController } from './dashboards.controller';
import { PersonalDashboardService } from './personal.service';
import { PreferencesService } from './preferences.service';
import { ProjectDashboardService } from './project-dashboard.service';
import { TimelineService } from './timeline.service';

@Module({
  imports: [ProjectsModule, ChangesModule],
  controllers: [DashboardsController, ScheduleController],
  providers: [ProjectDashboardService, TimelineService, PreferencesService, PersonalDashboardService, ForecastService, RescheduleService],
  exports: [PersonalDashboardService],
})
export class DashboardsModule {}
