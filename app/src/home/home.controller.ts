import { Controller, Get, NotFoundException, Req } from '@nestjs/common';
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
}
