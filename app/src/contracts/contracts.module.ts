import { Module } from '@nestjs/common';
import { ContractAdminController } from './admin.controller';
import { ContractAdminService } from './admin.service';

@Module({
  controllers: [ContractAdminController],
  providers: [ContractAdminService],
  exports: [ContractAdminService],
})
export class ContractsModule {}
