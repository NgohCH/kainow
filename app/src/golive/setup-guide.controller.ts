import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { SetupGuideService } from './setup-guide.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** The Administrator's setup guide (D173). The service answers 404 to anyone but an Active Enterprise Administrator. */
@Controller('setup-guide')
export class SetupGuideController {
  constructor(private readonly service: SetupGuideService) {}

  @Get()
  @AnySignedInUser()
  view(@Req() req: HttpRequest) {
    return this.service.view(who(req));
  }

  @Post('confirmations/:key')
  @HttpCode(200)
  @AnySignedInUser()
  confirm(@Param('key') key: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.service.change(who(req), key, 'confirm', body(b));
  }

  @Post('confirmations/:key/withdraw')
  @HttpCode(200)
  @AnySignedInUser()
  withdraw(@Param('key') key: string, @Req() req: HttpRequest) {
    return this.service.change(who(req), key, 'withdraw', {});
  }
}
