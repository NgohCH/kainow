import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { ContractAdminController } from './admin.controller';
import { ContractAdminService } from './admin.service';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';
import { ContractLinksController, ProjectContractController } from './projects.controller';
import { ProjectContractService } from './projects.service';
import { ContractReportController } from './report.controller';
import { ContractReportService } from './report.service';
import { ContractUploadController } from './upload/upload.controller';
import { ContractUploadService } from './upload/upload.service';

@Module({
  imports: [ProjectsModule],
  // The upload controller comes first: its routes (/contracts/uploads, ...) are literal.
  // The links and report controllers come before ContractsController, and the links controller before the report's
  // GET /contracts/:id: their literal routes (/contracts/lookups, /contracts/me, /contracts/export.csv, ...) must be
  // matched before any /contracts/:id route.
  controllers: [ContractUploadController, ContractAdminController, ContractLinksController, ContractReportController, ContractsController, ProjectContractController],
  providers: [ContractAdminService, ContractsService, ContractReportService, ProjectContractService, ContractUploadService],
  exports: [ContractAdminService, ContractsService, ContractReportService, ProjectContractService],
})
export class ContractsModule {}
