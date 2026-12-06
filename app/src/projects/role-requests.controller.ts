import { Body, Controller, HttpCode, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { RoleRequestsService } from './role-requests.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** A Project Manager's requests for an Owner or Sponsor (D172). Who may do what is decided in RoleRequestsService. */
@Controller()
export class RoleRequestsController {
  constructor(private readonly requests: RoleRequestsService) {}

  /** { role, suggestedName?, suggestedEmail?, note? } */
  @Post('projects/:id/role-requests')
  @AnySignedInUser()
  @HttpCode(201)
  raise(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.requests.raise(who(req), id, body(b));
  }

  @Post('role-requests/:id/withdraw')
  @AnySignedInUser()
  @HttpCode(200)
  withdraw(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.requests.withdraw(who(req), id);
  }
}
