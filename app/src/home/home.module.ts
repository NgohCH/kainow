import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { LeadershipModule } from '../leadership/leadership.module';
import { ProjectsModule } from '../projects/projects.module';
import { HomeController } from './home.controller';
import { HomeService } from './home.service';

@Module({
  imports: [ProjectsModule, DashboardsModule, LeadershipModule, AnalyticsModule],
  controllers: [HomeController],
  providers: [HomeService],
})
export class HomeModule {}
