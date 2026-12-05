import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { BulkChangeService } from './bulk-change.service';
import { ChangesController } from './changes.controller';
import { ChangesService } from './changes.service';
import { ClosureController } from './closure.controller';
import { ClosureService } from './closure.service';
import { DeadlineService } from './deadline.service';
import { FlagsService } from './flags.service';
import { PolicyController } from './policy.controller';
import { PolicyService } from './policy.service';

@Module({
  imports: [ProjectsModule],
  controllers: [PolicyController, ChangesController, ClosureController],
  providers: [PolicyService, ChangesService, FlagsService, ClosureService, DeadlineService, BulkChangeService],
  exports: [PolicyService, ChangesService, FlagsService],
})
export class ChangesModule {}
