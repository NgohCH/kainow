// Recurring tasks (D163): changing and stopping a series, through approval like any other change. Only the series is
// changed; copies already made are untouched.
import { BadRequestException, ConflictException } from '@nestjs/common';
import { writeAudit } from '../audit/audit';
import type { AuthUser } from '../auth/tokens';
import { type ChangeHandler, type Row, decidedBy, dryRun } from '../changes/handlers';
import { loadEffective } from '../notifications/settings';
import type { ProjectContext } from '../projects/access.service';
import { readEffortHours } from '../records/estimate';
import type { RecordsService } from '../records/records.service';
import { readTaskDescription } from '../records/task-description';
import { type End, type Recurrence, type Rule, END_BEFORE_FIRST, dueDates, readRecurrence, sameEnd, sameRule } from './rules';
import { addSeriesEvent, listNames } from './series-handlers';

export const SERIES_NOTHING_CHANGED = 'Change at least one of the assignee, the estimate, the rule, the end, the lead time, the title or the description.';
export const NOT_A_SERIES_PROPOSER = 'Only the Project Manager, a Deputy, an Owner or a Sponsor can change or stop a repeating task.';
export const SERIES_ENDED = 'This repeating task has ended. Propose a new repeating task instead.';
const REASON_NEEDED = 'A reason is required.';
const TITLE_NEEDED = 'Write the task wording (up to 2000 characters).';

const isBlank = (v: unknown) => v === undefined || v === null || v === '';
const reasonOf = (terms: Record<string, unknown>): string => {
  const r = typeof terms.reason === 'string' ? terms.reason.trim() : '';
  if (r === '') throw new BadRequestException(REASON_NEEDED);
  return r;
};
const sameRecurrence = (a: Recurrence, b: Recurrence) => sameRule(a.rule, b.rule) && sameEnd(a.end, b.end) && a.leadDays === b.leadDays;
const endOf = (target: Row): End => (target.untilOn ? { until: target.untilOn as string } : { count: target.max_count as number });
const recurrenceOf = (target: Row): Recurrence => ({ rule: target.rule as Rule, end: endOf(target), leadDays: target.lead_days as number });

function mayChangeSeries(ctx: ProjectContext): string | null {
  return ctx.roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor') ? null : NOT_A_SERIES_PROPOSER;
}

function assertActive(target: Row): void {
  if (target.status !== 'active') throw new ConflictException(SERIES_ENDED);
}

/** The words for each part a change names, for the series history. */
const PART_WORDS: Record<string, string> = {
  assignee: 'assignee', effortHours: 'estimate', rule: 'rule', end: 'end', leadDays: 'lead time', title: 'title', description: 'description',
};

/** amend_series and stop_series (spec §8): proposed by the PM, a Deputy, an Owner or a Sponsor; Active projects only. */
export function seriesChangeHandlers(deps: { records: RecordsService }): ChangeHandler[] {
  const { records } = deps;

  const assigneePart = (v: Record<string, unknown>): Record<string, unknown> => {
    if (!isBlank(v.assigneeId)) return { assigneeId: v.assigneeId };
    if (!isBlank(v.inviteEmail)) return { inviteEmail: typeof v.inviteEmail === 'string' ? v.inviteEmail.trim().toLowerCase() : v.inviteEmail };
    return {};
  };

  /** The recurrence the terms give, with the series' own lead time when they name none. */
  const recurrenceFrom = (target: Row, v: unknown): Recurrence => {
    const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    return readRecurrence({ ...o, leadDays: o.leadDays === undefined || o.leadDays === null ? target.lead_days : o.leadDays });
  };

  const amend: ChangeHandler = {
    kind: 'amend_series',
    targetKind: 'task_series',
    mayPropose: (ctx) => mayChangeSeries(ctx),
    async validate(c, ctx, target, terms, user, at) {
      const reason = reasonOf(terms);
      assertActive(target);
      const out: Record<string, unknown> = {};
      const who = assigneePart(terms);
      if (Object.keys(who).length > 0) {
        // Worked out as applying would, with nothing kept (no invitation, no account).
        const id = await dryRun(c, async () => (await records.assignee(c, ctx, user, who, at)).userId);
        if (id !== target.assignee_id) Object.assign(out, who);
      }
      if (terms.effortHours !== undefined) {
        const effortHours = readEffortHours(terms.effortHours);
        if (effortHours !== ((target.effortHours ?? null) as number | null)) out.effortHours = effortHours;
      }
      if (terms.recurrence !== undefined && terms.recurrence !== null) {
        const next = recurrenceFrom(target, terms.recurrence);
        const now = recurrenceOf(target);
        if (!sameRecurrence(next, now)) {
          // Checked as authorising checks it: an end before the first due date, or an "until" over 104 copies, is refused.
          const { cal } = await loadEffective(c, ctx.project.id);
          if (dueDates(next.rule, target.firstDue as string, next.end, cal).length === 0) throw new BadRequestException(END_BEFORE_FIRST);
          out.recurrence = next;
        }
      }
      if (!isBlank(terms.title)) {
        const title = typeof terms.title === 'string' ? terms.title.trim() : '';
        if (title === '' || title.length > 2000) throw new BadRequestException(TITLE_NEEDED);
        if (title !== target.title) out.title = title;
      }
      // A description given blank removes the one there is.
      if (terms.description !== undefined) {
        const description = readTaskDescription(terms.description);
        if (description !== (target.description ?? null)) out.description = description;
      }
      if (Object.keys(out).length === 0) throw new ConflictException(SERIES_NOTHING_CHANGED);
      return { ...out, reason };
    },
    async apply(c, ctx, target, terms, request, at) {
      assertActive(target);
      const by = await decidedBy(c, request);
      const detail: Record<string, unknown> = {};
      let assigneeId = target.assignee_id as string;
      let invitationId = (target.invitation_id ?? null) as string | null;
      let deliver: (() => Promise<boolean>) | undefined;
      if (!isBlank(terms.assigneeId) || !isBlank(terms.inviteEmail)) {
        // A new invited address gives the series a new invitation; a project person clears it.
        const who = await records.assignee(c, ctx, by, terms, at);
        if (who.userId !== assigneeId) detail.assignee = { from: assigneeId, to: who.userId };
        assigneeId = who.userId;
        invitationId = who.invitationId;
        if (who.deliver) deliver = who.deliver;
      }
      const effortBefore = (target.effortHours ?? null) as number | null;
      const effortHours = terms.effortHours === undefined ? effortBefore : (terms.effortHours as number | null);
      if (effortHours !== effortBefore) detail.effortHours = { from: effortBefore, to: effortHours };
      const before = recurrenceOf(target);
      const after = (terms.recurrence ?? before) as Recurrence;
      if (!sameRule(after.rule, before.rule)) detail.rule = { from: before.rule, to: after.rule };
      if (!sameEnd(after.end, before.end)) detail.end = { from: before.end, to: after.end };
      if (after.leadDays !== before.leadDays) detail.leadDays = { from: before.leadDays, to: after.leadDays };
      const title = typeof terms.title === 'string' ? terms.title : (target.title as string);
      if (title !== target.title) detail.title = { from: target.title, to: title };
      const descBefore = (target.description ?? null) as string | null;
      const description = terms.description === undefined ? descBefore : (terms.description as string | null);
      if (description !== descBefore) detail.description = { from: descBefore, to: description };
      await c.query(
        `UPDATE task_series SET assignee_id = $2, invitation_id = $3, effort_hours = $4, rule = $5, until_on = $6, max_count = $7, lead_days = $8, title = $9, description = $10 WHERE id = $1`,
        [
          target.id, assigneeId, invitationId, effortHours, JSON.stringify(after.rule), 'until' in after.end ? after.end.until : null, 'count' in after.end ? after.end.count : null,
          after.leadDays, title, description,
        ],
      );
      const parts = Object.keys(detail).map((k) => PART_WORDS[k] ?? k);
      await addSeriesEvent(c, target.id as string, 'amended', parts.length > 0 ? `Changed the ${listNames(parts)}: ${terms.reason as string}` : `Approved, already as asked: ${terms.reason as string}`, { ...detail, requestId: request.id }, by.id, at);
      await writeAudit(c, { at, action: 'series.amended', actorUserId: by.id, subjectType: 'project', subjectId: ctx.project.id, detail: { seriesId: target.id, requestId: request.id, fields: Object.keys(detail) } });
      return { record: { kind: 'series', id: target.id as string }, ...(deliver ? { deliver } : {}) };
    },
  };

  const stop: ChangeHandler = {
    kind: 'stop_series',
    targetKind: 'task_series',
    mayPropose: (ctx) => mayChangeSeries(ctx),
    async validate(_c, _ctx, target, terms) {
      const reason = reasonOf(terms);
      assertActive(target);
      return { reason };
    },
    async apply(c, ctx, target, terms, request, at) {
      assertActive(target);
      const by = (await decidedBy(c, request)) as AuthUser;
      await c.query(`UPDATE task_series SET status = 'stopped', stopped_by = $2, stopped_at = $3, stop_reason = $4 WHERE id = $1`, [target.id, by.id, at, terms.reason]);
      await addSeriesEvent(c, target.id as string, 'stopped', `Stopped: ${terms.reason as string}`, { requestId: request.id }, by.id, at);
      await writeAudit(c, { at, action: 'series.stopped', actorUserId: by.id, subjectType: 'project', subjectId: ctx.project.id, detail: { seriesId: target.id, requestId: request.id } });
      return { record: { kind: 'series', id: target.id as string } };
    },
  };

  return [amend, stop];
}

