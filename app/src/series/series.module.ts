import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { SeriesController } from './series.controller';
import { SeriesService } from './series.service';

// RecordsService comes from the global ExtractionModule, which builds and exports the one used by the running application.
@Module({ imports: [ProjectsModule], controllers: [SeriesController], providers: [SeriesService], exports: [SeriesService] })
export class SeriesModule {}
