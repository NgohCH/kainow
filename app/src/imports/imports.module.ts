import { Module } from '@nestjs/common';
import { ChangesModule } from '../changes/changes.module';
import { ProjectsModule } from '../projects/projects.module';
import { ImportBatchesService } from './authorise';
import { ImportProposalsController, ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

@Module({ imports: [ProjectsModule, ChangesModule], controllers: [ImportsController, ImportProposalsController], providers: [ImportsService, ImportBatchesService] })
export class ImportsModule {}
