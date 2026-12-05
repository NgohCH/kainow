import { Module } from '@nestjs/common';
import { ContractAdminController } from './admin.controller';
import { ContractAdminService } from './admin.service';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';

@Module({
  controllers: [ContractAdminController, ContractsController],
  providers: [ContractAdminService, ContractsService],
  exports: [ContractAdminService, ContractsService],
})
export class ContractsModule {}
