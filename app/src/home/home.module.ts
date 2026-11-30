import { Module } from '@nestjs/common';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { ProjectsModule } from '../projects/projects.module';
import { HomeController } from './home.controller';
import { HomeService } from './home.service';

@Module({
  imports: [ProjectsModule, DashboardsModule],
  controllers: [HomeController],
  providers: [HomeService],
})
export class HomeModule {}
