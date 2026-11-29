import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { ForecastService } from './forecast.service';
import { RescheduleService } from './reschedule.service';

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/**
 * `GET /projects/:id/schedule` (11a.4, plan call 9): the Gantt's rows and forecasts; and Reschedule (spec §7), its
 * preview and its batch. Access is decided in the services.
 */
@Controller('projects/:id')
export class ScheduleController {
  constructor(
    private readonly forecasts: ForecastService,
    private readonly reschedules: RescheduleService,
  ) {}

  /** On a parent, `?page=&sort=&dir=&states=` as the grid: one summary row per sub-project (spec §9). */
  @Get('schedule')
  @AnySignedInUser()
  schedule(@Param('id') id: string, @Query() query: Record<string, unknown>, @Req() req: HttpRequest) {
    return this.forecasts.schedule(who(req), id, query);
  }

  /** A parent's row expanded: the sub-project's shared items with their forecasts, its local items counted. */
  @Get('schedule/sub-projects/:subId')
  @AnySignedInUser()
  subProjectSchedule(@Param('id') id: string, @Param('subId') subId: string, @Req() req: HttpRequest) {
    return this.forecasts.subProjectSchedule(who(req), id, subId);
  }

  /** The open tasks whose forecast differs from their approved dates: old and new dates, and why. */
  @Get('reschedule')
  @AnySignedInUser()
  reschedulePreview(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.reschedules.preview(who(req), id);
  }

  /** { taskIds } — one reschedule_task request per listed line, in one batch; on a parent { sharedItemIds } — one amend_shared_item each. */
  @Post('reschedule')
  @AnySignedInUser()
  @HttpCode(201)
  reschedule(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.reschedules.submit(who(req), id, b && typeof b === 'object' ? (b as { taskIds?: unknown; sharedItemIds?: unknown }) : {});
  }
}
