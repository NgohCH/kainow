import { Controller, Get, NotFoundException, Param, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import { ForecastService } from './forecast.service';

/** `GET /projects/:id/schedule` (11a.4, plan call 9): the Gantt's rows and forecasts. Access is decided in the service. */
@Controller('projects/:id')
export class ScheduleController {
  constructor(private readonly forecasts: ForecastService) {}

  @Get('schedule')
  @AnySignedInUser()
  schedule(@Param('id') id: string, @Req() req: HttpRequest) {
    const user = req.auth?.user;
    if (!user) throw new NotFoundException();
    return this.forecasts.schedule(user, id);
  }
}
