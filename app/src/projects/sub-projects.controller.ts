import { Body, Controller, HttpCode, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { AnySignedInUser, NotForOutside } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { SubProjectsService } from './sub-projects.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** Sub-projects under a parent project (D144). Access is decided per project inside the service. */
@Controller('projects/:id/sub-projects')
export class SubProjectsController {
  constructor(private readonly subProjects: SubProjectsService) {}

  /** { name, purpose? } → { id }. The parent's Project Manager, while the parent is Planned or Active. */
  @Post()
  @AnySignedInUser()
  @NotForOutside()
  @HttpCode(201)
  create(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.subProjects.create(who(req), id, body(b));
  }

  /** { membershipId | null } → { lead }. The parent's Project Manager marks a local Deputy as the sub-project's lead. */
  @Post(':subId/lead')
  @AnySignedInUser()
  @HttpCode(200)
  markLead(@Param('id') id: string, @Param('subId') subId: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.subProjects.markLead(who(req), id, subId, body(b));
  }
}
