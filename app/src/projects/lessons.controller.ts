import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { AnySignedInUser, NotForOutside } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { LessonsService } from './lessons.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** Lessons learned (D165). Who may do what is decided in LessonsService. */
@Controller()
export class LessonsController {
  constructor(private readonly lessons: LessonsService) {}

  @Get('projects/:id/lessons')
  @AnySignedInUser()
  list(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.lessons.list(who(req), id);
  }

  /** { kind, text, linkKind?, linkId? } */
  @Post('projects/:id/lessons')
  @AnySignedInUser()
  @HttpCode(201)
  add(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.lessons.add(who(req), id, body(b));
  }

  /** { lessonIds } */
  @Post('projects/:id/lessons/pass-on')
  @AnySignedInUser()
  @HttpCode(200)
  passOn(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.lessons.passOn(who(req), id, body(b), true);
  }

  /** { lessonIds } */
  @Post('projects/:id/lessons/withdraw')
  @AnySignedInUser()
  @HttpCode(200)
  withdraw(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.lessons.passOn(who(req), id, body(b), false);
  }

  /** { kind?, text? } */
  @Post('projects/:id/lessons/:lessonId/edit')
  @AnySignedInUser()
  @HttpCode(200)
  edit(@Param('id') id: string, @Param('lessonId') lessonId: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.lessons.edit(who(req), id, lessonId, body(b));
  }

  /** { reason? } */
  @Post('projects/:id/lessons/:lessonId/delete')
  @AnySignedInUser()
  @HttpCode(200)
  remove(@Param('id') id: string, @Param('lessonId') lessonId: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.lessons.remove(who(req), id, lessonId, body(b));
  }

  /** For the New project page: ?type=<stage template id>&all=1 */
  @Get('lessons/passed-on')
  @AnySignedInUser()
  @NotForOutside()
  passedOn(@Query('type') type: unknown, @Query('all') all: unknown, @Req() req: HttpRequest) {
    return this.lessons.passedOn(who(req), type, all === '1');
  }
}
