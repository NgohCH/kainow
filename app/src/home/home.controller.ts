import { BadRequestException, Controller, Get, NotFoundException, Query, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { HomeService } from './home.service';

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** The Home dashboard (11a.5 spec section 10). What each item counts is decided per project inside the service. */
@Controller()
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get('dashboard/home')
  @AnySignedInUser()
  get(@Req() req: HttpRequest) {
    return this.home.get(who(req));
  }

  /** The projects behind a project tile or chart cell: `?has=…`, and `from`/`to` for `due` (spec section 7). */
  @Get('dashboard/home/projects')
  @AnySignedInUser()
  async projects(@Req() req: HttpRequest, @Query('has') has?: string, @Query('from') from?: string, @Query('to') to?: string) {
    const out = await this.home.projectsBehind(who(req), { has: typeof has === 'string' ? has : '', from: typeof from === 'string' ? from : undefined, to: typeof to === 'string' ? to : undefined });
    if ('error' in out) throw new BadRequestException(out.error);
    return out;
  }
}
