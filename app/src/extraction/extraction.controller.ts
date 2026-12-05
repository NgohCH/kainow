import { Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/database.module';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { AudienceService } from '../discussion/audience.service';
import { ProjectAccess } from '../projects/access.service';
import { type ProjectAction, decide } from '../projects/matrix';
import { ExtractionService, proposalRuns } from './extraction.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: string): string => (UUID.test(v) ? v : fail());
const fail = (): never => {
  throw new NotFoundException();
};
const versionNumber = (v: string): number => (/^[1-9][0-9]{0,8}$/.test(v) ? Number(v) : fail());
const who = (req: HttpRequest): AuthUser => req.auth?.user ?? fail();
const bodyOf = (body: unknown): Record<string, unknown> => (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

export const MISSING_ACCOUNTABILITY = 'The project is missing a required role, so proposals cannot be approved until it is repaired.';

/** Extraction and review. Every route is checked against the project the note or run belongs to. */
@Controller()
export class ExtractionController {
  constructor(
    private readonly extraction: ExtractionService,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly access: ProjectAccess,
    private readonly audiences: AudienceService,
  ) {}

  /** Outside the note's audience (or its submitter and reviewers) the note, its runs and proposals do not exist (404). */
  private async forSource(req: HttpRequest, sourceId: string, action: ProjectAction) {
    const { row } = await this.audiences.assertSourceReadable(who(req), uuid(sourceId));
    return this.access.authorize(who(req), action, row.projectId);
  }

  private async forRun(req: HttpRequest, runId: string, action: ProjectAction) {
    await this.access.projectOfRun(uuid(runId));
    const { rows } = await this.pool.query(
      `SELECT v.source_id AS "sourceId" FROM extraction_runs r JOIN source_versions v ON v.id = r.source_version_id WHERE r.id = $1`,
      [runId],
    );
    return this.forSource(req, rows[0].sourceId, action);
  }

  /**
   * The project's extraction runs for the Proposals tab (11a spec 6.3): read-only, with the notes list's permission and
   * source-audience filter, so a Restricted source's runs are not listed outside its audience; runs on analysed
   * discussions are listed the same way. Served beside `GET projects/:id/proposals` (the people's proposals), whose
   * address was already taken.
   */
  @Get('projects/:projectId/proposal-runs')
  @AnySignedInUser()
  async runs(@Param('projectId') projectId: string, @Req() req: HttpRequest) {
    const ctx = await this.access.authorize(who(req), 'note.view', uuid(projectId));
    return { runs: await proposalRuns(this.pool, ctx.project.id, who(req).id, ctx.today) };
  }

  /** Asks the AI to propose decisions, actions, questions and risks from one exact version. Returns at once (202). */
  @Post('notes/:id/versions/:n/extractions')
  @AnySignedInUser()
  @HttpCode(202)
  async start(@Param('id') id: string, @Param('n') n: string, @Req() req: HttpRequest) {
    await this.forSource(req, id, 'extraction.run');
    return this.extraction.request(id, versionNumber(n), who(req).id);
  }

  @Get('notes/:id/versions/:n/extractions')
  @AnySignedInUser()
  async list(@Param('id') id: string, @Param('n') n: string, @Req() req: HttpRequest) {
    await this.forSource(req, id, 'note.view');
    return this.extraction.listForVersion(id, versionNumber(n));
  }

  /** The run's state and, once finished, its proposals. */
  @Get('extractions/:runId')
  @AnySignedInUser()
  async get(@Param('runId') runId: string, @Req() req: HttpRequest) {
    const ctx = await this.forRun(req, runId, 'note.view');
    const view = await this.extraction.getRun(runId);
    // What this viewer may do here, so the page offers only those controls and says why not.
    const review = decide({ action: 'proposal.review', roles: ctx.roles, status: ctx.project.status });
    const edit = decide({ action: 'proposal.edit', roles: ctx.roles, status: ctx.project.status });
    const approve = review.allowed && !ctx.missingAccountability;
    const note = !review.allowed ? review.reason : ctx.missingAccountability ? MISSING_ACCOUNTABILITY : null;
    return { ...view, projectId: ctx.project.id, permissions: { approve, reject: review.allowed, edit: edit.allowed, note } };
  }

  /** Approve or reject one proposal: { decision, sourceVersionId, occurrence?, reason? } (occurrence is needed to approve a quote that repeats; reason is an optional note, up to 500 characters, kept with a rejection). */
  @Post('extractions/:runId/items/:itemId/review')
  @AnySignedInUser()
  @HttpCode(200)
  async review(@Param('runId') runId: string, @Param('itemId') itemId: string, @Body() body: unknown, @Req() req: HttpRequest) {
    const ctx = await this.forRun(req, runId, 'proposal.review');
    // No new authorisations while a required role is missing (V1.0 role rules); rejection is allowed.
    const b = bodyOf(body);
    if (ctx.missingAccountability && b.decision === 'approved') throw new ConflictException(MISSING_ACCOUNTABILITY);
    return this.extraction.review(runId, uuid(itemId), { decision: b.decision, sourceVersionId: b.sourceVersionId, occurrence: b.occurrence, reason: b.reason }, who(req).id);
  }

  /** The meeting date for one note version, when the notes do not give it or give it wrongly: { meetingDate: 'YYYY-MM-DD' }. */
  @Post('notes/:id/versions/:n/meeting-date')
  @AnySignedInUser()
  @HttpCode(200)
  async setMeetingDate(@Param('id') id: string, @Param('n') n: string, @Body() body: unknown, @Req() req: HttpRequest) {
    await this.forSource(req, id, 'meeting_date.set');
    return this.extraction.setMeetingDate(id, versionNumber(n), bodyOf(body).meetingDate, who(req).id);
  }

  /**
   * Replace a proposal's wording and correct its type: { sourceVersionId, text, owner?, due?, dueEarliest?, dueLatest?, dueEvent?,
   * ignoreModelEvent?, kind?, reason? } (reason required when kind changes, D130). Sends it back to review.
   */
  @Post('extractions/:runId/items/:itemId/edit')
  @AnySignedInUser()
  @HttpCode(200)
  async edit(@Param('runId') runId: string, @Param('itemId') itemId: string, @Body() body: unknown, @Req() req: HttpRequest) {
    await this.forRun(req, runId, 'proposal.edit');
    const b = bodyOf(body);
    return this.extraction.edit(
      runId,
      uuid(itemId),
      {
        sourceVersionId: b.sourceVersionId, text: b.text, owner: b.owner, due: b.due,
        dueEarliest: b.dueEarliest, dueLatest: b.dueLatest, dueEvent: b.dueEvent, ignoreModelEvent: b.ignoreModelEvent,
        kind: b.kind, reason: b.reason,
      },
      who(req).id,
    );
  }
}
