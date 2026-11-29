import { Controller, Get, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { ParentViewsService } from './parent-views.service';

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** The parent's combined views (D144, spec §8). Who may read them is decided in the service. */
@Controller('projects/:id')
export class ParentViewsController {
  constructor(private readonly views: ParentViewsService) {}

  /** `?page=&sort=name|progress|overdue|blocked|dueSoon|activity&dir=asc|desc&states=&statuses=` */
  @Get('grid')
  @AnySignedInUser()
  grid(@Param('id') id: string, @Query() query: Record<string, unknown>, @Req() req: HttpRequest) {
    return this.views.grid(who(req), id, query);
  }

  /** `?page=&sort=&dir=`: the open sub-projects, paged, and `apart`, the Deferred and Closed ones. */
  @Get('sub-projects')
  @AnySignedInUser()
  subProjects(@Param('id') id: string, @Query() query: Record<string, unknown>, @Req() req: HttpRequest) {
    return this.views.subProjects(who(req), id, query);
  }

  @Get('overview')
  @AnySignedInUser()
  overview(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.views.overview(who(req), id);
  }
}
