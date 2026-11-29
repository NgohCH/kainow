import { Controller, Get, NotFoundException, Param, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { SharedItemsService } from './shared-items.service';

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/**
 * A parent's shared items (D144). Changing or removing one is "Propose a change" on the parent
 * (POST /projects/:id/changes, kinds amend_shared_item and remove_shared_item); a copy's own due date is a change in its
 * sub-project (set_own_dates); a copy's first assignee is POST /records/tasks/:id/assign (RecordsController, so it is
 * matched before the task actions).
 */
@Controller()
export class SharedItemsController {
  constructor(private readonly sharedItems: SharedItemsService) {}

  /** { sharedItems: [...] }: with progress and own-dates review for the leadership; the common part for a sub-project's Member. */
  @Get('projects/:id/shared-items')
  @AnySignedInUser()
  list(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.sharedItems.list(who(req), id);
  }
}
