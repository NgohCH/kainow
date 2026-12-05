import { Controller, Get, NotFoundException, Param, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { SeriesService } from './series.service';

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** Repeating tasks (D163). Access is decided per project inside the service. */
@Controller()
export class SeriesController {
  constructor(private readonly series: SeriesService) {}

  @Get('projects/:id/series')
  @AnySignedInUser()
  list(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.series.list(who(req), id);
  }

  @Get('series/:id')
  @AnySignedInUser()
  get(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.series.get(who(req), id);
  }
}
