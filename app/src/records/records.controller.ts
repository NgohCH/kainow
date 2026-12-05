import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { type Authorised, RecordsService } from './records.service';
import { EvidenceService } from './evidence.service';
import { TaskSummaryService } from './task-summary';
import { noteUpload } from '../notes/notes.controller';
import { SharedItemsService } from '../shared-items/shared-items.service';
import type { QuestionAction, RiskAction } from './lifecycles';
import { TASK_ACTIONS, type TaskAction } from './tasks';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** 201 { record, delivered? } when made now, 200 { record } when made before, 202 { request } while it waits for approvers. */
const answer = (a: Authorised, res: { status: (n: number) => void }) => {
  if ('waiting' in a) {
    res.status(202);
    return { request: a.request };
  }
  const { created, ...out } = a;
  res.status(created ? 201 : 200);
  return out;
};

/** Authorised records. Access is decided per project by ProjectAccess inside the service. */
@Controller()
export class RecordsController {
  constructor(
    private readonly records: RecordsService,
    private readonly sharedItems: SharedItemsService,
    private readonly evidence: EvidenceService,
    private readonly taskSummary: TaskSummaryService,
  ) {}

  /** The next milestone and how many are missed (and, later, the effort totals) for the Overview. */
  @Get('projects/:id/task-summary')
  @AnySignedInUser()
  summary(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.taskSummary.summary(who(req), id);
  }

  /**
   * Authorise one proposal into its record. 201 when created; 200 with the existing record when the proposal
   * was already authorised (a repeated click); 202 with the request when more approvers are needed. Body by kind: task { assigneeId | inviteEmail, dueOn, subtasks?, description? },
   * question { requesterId? }, risk { severity, responsibleId?, reviewOn? }, decision { rationale? }.
   */
  @Post('extractions/:runId/items/:itemId/authorise')
  @AnySignedInUser()
  async authorise(
    @Param('runId') runId: string,
    @Param('itemId') itemId: string,
    @Body() b: unknown,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: { status: (n: number) => void },
  ) {
    return answer(await this.records.authoriseItem(who(req), runId, itemId, body(b)), res);
  }

  /** A person's own proposal: { kind: 'action' | 'decision' | 'question' | 'risk', text, owner?, due?, description? } (description: actions only) */
  @Post('projects/:id/proposals')
  @AnySignedInUser()
  @HttpCode(201)
  propose(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.records.propose(who(req), id, body(b));
  }

  @Get('projects/:id/proposals')
  @AnySignedInUser()
  proposals(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.records.proposals(who(req), id);
  }

  /**
   * { items: [{ proposalId, assigneeId, dueOn, subtasks?, ... }] }, each as for POST /proposals/:id/authorise, at most 100.
   * { results: [{ proposalId, ok, error?, record?, waiting? }] }: each is authorised on its own.
   */
  @Post('projects/:id/proposals/authorise-many')
  @AnySignedInUser()
  @HttpCode(200)
  authoriseMany(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.records.authoriseMany(who(req), id, body(b));
  }

  /** Same body as authorising an extraction proposal; 201 when created, 200 when already authorised, 202 when waiting. */
  @Post('proposals/:id/authorise')
  @AnySignedInUser()
  async authoriseProposal(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest, @Res({ passthrough: true }) res: { status: (n: number) => void }) {
    return answer(await this.records.authoriseProposal(who(req), id, body(b)), res);
  }

  /** { reason } */
  @Post('proposals/:id/reject')
  @AnySignedInUser()
  @HttpCode(200)
  rejectProposal(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.records.rejectProposal(who(req), id, body(b));
  }

  @Get('records/tasks/:id')
  @AnySignedInUser()
  task(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.records.getTask(who(req), id);
  }

  /** { text, owner?, due?, description? } — proposes a follow-up task for a cancelled one (a people's proposal). */
  @Post('records/tasks/:id/follow-up')
  @AnySignedInUser()
  @HttpCode(201)
  followUp(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.records.followUp(who(req), id, body(b));
  }

  /**
   * { assigneeId | inviteEmail } — a shared copy's first assignee (D144), by the sub-project lead or the Project Manager,
   * without approval. Declared before the task actions so `assign` is never read as one.
   */
  @Post('records/tasks/:id/assign')
  @AnySignedInUser()
  @HttpCode(200)
  assign(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.sharedItems.assign(who(req), id, body(b));
  }

  /**
   * { sourceVersionId | outputId } — links a version of one of the project's sources, or an approved output, as evidence
   * on the task (D144, spec §7). Declared before the task actions so `evidence` is never read as one.
   */
  @Post('records/tasks/:id/evidence')
  @AnySignedInUser()
  @HttpCode(201)
  addEvidence(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.evidence.add(who(req), id, body(b));
  }

  /** Multipart with a `file` and an optional `title`: the file becomes an Evidence source of the project, linked to the task. */
  @Post('records/tasks/:id/evidence/upload')
  @AnySignedInUser()
  @HttpCode(201)
  @UseInterceptors(noteUpload)
  uploadEvidence(@Param('id') id: string, @UploadedFile() file: { originalname: string; buffer: Buffer } | undefined, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.evidence.upload(who(req), id, file, body(b).title);
  }

  /** Removes one evidence line; the history records it and the source is kept. */
  @Post('records/tasks/:id/evidence/:evidenceId/remove')
  @AnySignedInUser()
  @HttpCode(200)
  removeEvidence(@Param('id') id: string, @Param('evidenceId') evidenceId: string, @Req() req: HttpRequest) {
    return this.evidence.remove(who(req), id, evidenceId);
  }

  /** { note?, overrideReason? } — action is start, block, unblock, complete or reopen. */
  @Post('records/tasks/:id/:action')
  @AnySignedInUser()
  @HttpCode(200)
  taskAction(@Param('id') id: string, @Param('action') action: string, @Body() b: unknown, @Req() req: HttpRequest) {
    if (!TASK_ACTIONS.includes(action as TaskAction)) throw new NotFoundException();
    return this.records.taskAction(who(req), id, action as TaskAction, body(b));
  }

  /** answer { text } | resolve { note? } | reopen { reason } | withdraw { reason } */
  @Post('records/questions/:id/:action')
  @AnySignedInUser()
  @HttpCode(200)
  questionAction(@Param('id') id: string, @Param('action') action: string, @Body() b: unknown, @Req() req: HttpRequest) {
    if (!['answer', 'resolve', 'reopen', 'withdraw'].includes(action)) throw new NotFoundException();
    return this.records.questionAction(who(req), id, action as QuestionAction, body(b));
  }

  /** { note, mitigation?, responsibleId?, reviewOn? } — action is mitigate, update, accept, resolve or reopen. */
  @Post('records/risks/:id/:action')
  @AnySignedInUser()
  @HttpCode(200)
  riskAction(@Param('id') id: string, @Param('action') action: string, @Body() b: unknown, @Req() req: HttpRequest) {
    if (!['mitigate', 'update', 'accept', 'resolve', 'reopen'].includes(action)) throw new NotFoundException();
    return this.records.riskAction(who(req), id, action as RiskAction, body(b));
  }

  @Get('projects/:id/records')
  @AnySignedInUser()
  list(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.records.list(who(req), id);
  }
}
