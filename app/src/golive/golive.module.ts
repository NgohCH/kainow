import { Module } from '@nestjs/common';
import { OpsModule } from '../ops/ops.module';
import { GoLiveController } from './golive.controller';
import { GoLiveService } from './golive.service';
import { SetupGuideController } from './setup-guide.controller';
import { SetupGuideService } from './setup-guide.service';

@Module({ imports: [OpsModule], controllers: [GoLiveController, SetupGuideController], providers: [GoLiveService, SetupGuideService], exports: [GoLiveService] })
export class GoLiveModule {}
