import { Module } from '@nestjs/common';
import { ContractAdminController } from './admin.controller';
import { ContractAdminService } from './admin.service';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';
import { ContractReportController } from './report.controller';
import { ContractReportService } from './report.service';

@Module({
  // The report controller comes before ContractsController: its literal routes (/contracts/me, /contracts/export.csv)
  // must be matched before any /contracts/:id route.
  controllers: [ContractAdminController, ContractReportController, ContractsController],
  providers: [ContractAdminService, ContractsService, ContractReportService],
  exports: [ContractAdminService, ContractsService, ContractReportService],
})
export class ContractsModule {}
