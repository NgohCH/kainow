import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { BulkChangeService } from './bulk-change.service';
import { ChangesService } from './changes.service';
import { DeadlineService, isBatchKind } from './deadline.service';
import { FlagsService } from './flags.service';
import type { TargetKind } from './handlers';
import type { ChangeKind } from './rules';
import { RESCHEDULE_FROM_SCHEDULE } from '../forecast/reschedule-handler';

/** A change sent from a screen is always on its own; groups of changes are prepared by the server. */
export const BATCH_FROM_SERVER_ONLY = 'Send this change on its own. Groups of changes are prepared by the screens that make them.';

export const CLOSURE_BATCH_ONLY = 'A cancellation for closing is prepared on the Closing screen.';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** Change requests. Access is decided per project inside the service. */
@Controller()
export class ChangesController {
  constructor(
    private readonly changes: ChangesService,
    private readonly flags: FlagsService,
    private readonly deadline: DeadlineService,
    private readonly bulk: BulkChangeService,
  ) {}

  /** { kind, targetKind, targetId, terms, reason?, approve? } — `approve: true` also approves it, for an Owner or Sponsor. */
  @Post('projects/:id/changes')
  @AnySignedInUser()
  @HttpCode(201)
  submit(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    const x = body(b);
    // A group of changes (a batch) is made only by the server: deadline review, reschedule, bulk change, import and
    // closing each create their own id. A client never names one, so nobody can slip a request into someone else's
    // group and have it approved with that group's single "Approve all". The closure batch (named by the project's
    // own id) keeps its own message.
    if (x.batchId !== undefined && x.batchId !== null) {
      if (typeof x.batchId === 'string' && x.batchId.toLowerCase() === id.toLowerCase()) throw new BadRequestException(CLOSURE_BATCH_ONLY);
      throw new BadRequestException(BATCH_FROM_SERVER_ONLY);
    }
    // Its dates and reason are worked out by the server from the forecast, never typed (11a.4, spec §7).
    if (x.kind === 'reschedule_task') throw new BadRequestException(RESCHEDULE_FROM_SCHEDULE);
    // A shared item's reschedule (an amendment with a cause) is prepared by Reschedule on the parent, never typed.
    if (x.kind === 'amend_shared_item' && x.terms && typeof x.terms === 'object' && (x.terms as Record<string, unknown>).cause !== undefined) {
      throw new BadRequestException(RESCHEDULE_FROM_SCHEDULE);
    }
    return this.changes.submit(
      who(req),
      id,
      {
        kind: x.kind as ChangeKind,
        targetKind: x.targetKind as TargetKind,
        targetId: typeof x.targetId === 'string' ? x.targetId : '',
        terms: (x.terms ?? {}) as Record<string, unknown>,
        batchId: null,
        reason: typeof x.reason === 'string' ? x.reason : null,
      },
      { approveNow: x.approve === true },
    );
  }

  /** ?status=pending lists only the waiting requests. */
  @Get('projects/:id/changes')
  @AnySignedInUser()
  async list(@Param('id') id: string, @Query('status') status: string | undefined, @Req() req: HttpRequest) {
    return { requests: await this.changes.list(who(req), id, status) };
  }

  /** { taskIds, change, reason? } — what each chosen task would do; nothing is written (D162). */
  @Post('projects/:id/bulk-changes/check')
  @AnySignedInUser()
  @HttpCode(200)
  bulkCheck(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.bulk.check(who(req), id, body(b));
  }

  /** { taskIds, change, reason } — one request per task, in one batch approved with one action (D162). */
  @Post('projects/:id/bulk-changes')
  @AnySignedInUser()
  @HttpCode(201)
  bulkSend(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.bulk.send(who(req), id, body(b));
  }

  /** The marked tasks of a Deferred, Closed or Active project, for the Project Manager or a Deputy. */
  @Get('projects/:id/deadline-review')
  @AnySignedInUser()
  deadlineReview(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.deadline.view(who(req), id);
  }

  /** { tasks: [{ taskId, dueOn }] } — one deadline_review request per task, in one batch. */
  @Post('projects/:id/deadline-review')
  @AnySignedInUser()
  @HttpCode(201)
  submitDeadlineReview(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.deadline.submit(who(req), id, body(b));
  }

  /**
   * { kind? } — 'deadline', 'reschedule' or 'bulk': the group the calling screen shows. Approves every waiting request
   * of the batch that the signed-in Owner or Sponsor may approve and that belongs to the group; any other is refused.
   */
  @Post('changes/batch/:batchId/approve')
  @AnySignedInUser()
  @HttpCode(200)
  approveBatch(@Param('batchId') batchId: string, @Body() b: unknown, @Req() req: HttpRequest) {
    const expect = body(b).kind;
    if (expect !== undefined && !isBatchKind(expect)) throw new BadRequestException('Choose which group of changes to approve.');
    return this.deadline.approveBatch(who(req), batchId, expect);
  }

  /** { note } by the Project Manager or a Deputy. */
  @Post('review-flags/:id/clear')
  @AnySignedInUser()
  @HttpCode(200)
  clearFlag(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.flags.clear(who(req), id, body(b).note);
  }

  /** { version, terms? } */
  @Post('changes/:id/approve')
  @AnySignedInUser()
  @HttpCode(200)
  approve(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.changes.approve(who(req), id, body(b));
  }

  /** { reason } */
  @Post('changes/:id/reject')
  @AnySignedInUser()
  @HttpCode(200)
  reject(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.changes.reject(who(req), id, body(b));
  }

  /** { reason } */
  @Post('changes/:id/withdraw')
  @AnySignedInUser()
  @HttpCode(200)
  withdraw(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.changes.withdraw(who(req), id, body(b));
  }

  /** { terms, reason } */
  @Post('changes/:id/revise')
  @AnySignedInUser()
  @HttpCode(200)
  revise(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.changes.revise(who(req), id, body(b));
  }
}
