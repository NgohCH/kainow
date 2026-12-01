import { Module } from '@nestjs/common';
import { OperationsController } from './operations.controller';
import { OperationsService } from './operations.service';
import { OpsSettingsService } from './settings.service';
import { UpdatesController } from '../updater/updates.controller';
import { AdminHealthController } from '../health/admin-health.controller';

@Module({
  controllers: [OperationsController, UpdatesController, AdminHealthController],
  providers: [OperationsService, OpsSettingsService],
  exports: [OperationsService, OpsSettingsService],
})
export class OpsModule {}
