import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { refuseSecretsIn } from '../common/reason';
import { PG_POOL } from '../db/database.module';
import { OperationsService } from '../ops/operations.service';
import { OperationsState } from '../ops/state';
import { firstBackupDue, registeredAt } from '../ops/status';
import { conditions, custodianRecorded, refreshChecklist } from './checklist';
import { type Confirmation, type ConfirmKey, GUIDE_MSG, type GuideView, buildGuide, isConfirmKey } from './setup-guide';

/** The Administrator's setup guide (D173): reads live state; records only its own two confirmations. */
@Injectable()
export class SetupGuideService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly operations: OperationsState,
    private readonly ops: OperationsService,
  ) {}

  /** Only Active Enterprise Administrators; everyone else is told the page does not exist (as the go-live checklist). */
  private async admin(user: AuthUser): Promise<void> {
    const ok = user.role === 'enterprise_administrator'
      && (await this.pool.query(`SELECT 1 FROM users WHERE id = $1 AND status = 'active'`, [user.id])).rowCount === 1;
    if (!ok) throw new NotFoundException();
  }

  async view(user: AuthUser): Promise<GuideView> {
    await this.admin(user);
    const now = this.now();
    // Kainow's own go-live ticks, as the checklist page makes them; not in protective read-only mode.
    if (!(await this.operations.isProtective())) await refreshChecklist(this.pool, now);
    const closedAt = (await this.pool.query(`SELECT closed_at FROM golive_checklist WHERE id = 1`)).rows[0]?.closed_at as Date | null ?? null;
    if (closedAt) {
      // After go-live the guide is finished: the checklist is the record and Operations shows what holds now.
      return { closedAt: closedAt.toISOString(), firstBackup: null, done: 0, total: 0, lines: [] };
    }
    const [holds, stepRows, custodian, signals, registered, ai, confirmations] = await Promise.all([
      conditions(this.pool, now),
      this.pool.query(`SELECT key, ticked_at IS NOT NULL AS done, skipped FROM golive_steps`),
      custodianRecorded(this.pool),
      this.ops.setupSignals(now),
      registeredAt(this.pool),
      this.pool.query(`SELECT EXISTS (SELECT 1 FROM ai_models WHERE state = 'approved') AS model, EXISTS (SELECT 1 FROM ai_spend_settings) AS limits`),
      this.pool.query(
        `SELECT c.key, c.confirmed_by, u.display_name, c.confirmed_at, c.note
           FROM setup_guide_confirmations c JOIN users u ON u.id = c.confirmed_by`,
      ),
    ]);
    const steps = Object.fromEntries(stepRows.rows.map((r) => [r.key as string, { done: r.done as boolean, skipped: r.skipped as boolean }]));
    const confirmed: Partial<Record<ConfirmKey, Confirmation>> = {};
    for (const r of confirmations.rows) {
      confirmed[r.key as ConfirmKey] = { by: { id: r.confirmed_by, name: r.display_name }, at: r.confirmed_at, note: r.note };
    }
    return buildGuide({
      closedAt: null,
      holds,
      steps,
      custodianRecorded: custodian,
      ...signals,
      firstBackup: firstBackupDue(registered, now),
      aiApprovedModel: ai.rows[0].model,
      aiLimitsSaved: ai.rows[0].limits,
      confirmations: confirmed,
    });
  }

  private noteOf(body: Record<string, unknown>): string | null {
    const n = body.note;
    if (n === undefined || n === null) return null;
    if (typeof n !== 'string') throw new BadRequestException(GUIDE_MSG.noteLong);
    const t = n.trim();
    if (t.length > 200) throw new BadRequestException(GUIDE_MSG.noteLong);
    refuseSecretsIn(t);
    return t === '' ? null : t;
  }

  async change(user: AuthUser, key: string, action: 'confirm' | 'withdraw', body: Record<string, unknown>): Promise<GuideView> {
    await this.admin(user);
    if (!isConfirmKey(key)) throw new NotFoundException();
    const note = action === 'confirm' ? this.noteOf(body) : null;
    const now = this.now();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      // The checklist's lock: a confirmation never lands after go-live has been recorded.
      const closed = (await c.query(`SELECT closed_at FROM golive_checklist WHERE id = 1 FOR UPDATE`)).rows[0]?.closed_at;
      if (closed) throw new ConflictException(GUIDE_MSG.closed);
      const existing = (await c.query(`SELECT note FROM setup_guide_confirmations WHERE key = $1 FOR UPDATE`, [key])).rows[0];
      if (action === 'confirm') {
        if (existing) throw new ConflictException(GUIDE_MSG.already);
        await c.query(`INSERT INTO setup_guide_confirmations (key, confirmed_by, confirmed_at, note) VALUES ($1, $2, $3, $4)`, [key, user.id, now, note]);
      } else {
        if (!existing) throw new ConflictException(GUIDE_MSG.notConfirmed);
        await c.query(`DELETE FROM setup_guide_confirmations WHERE key = $1`, [key]);
      }
      await writeAudit(c, {
        at: now,
        action: action === 'confirm' ? 'setup_guide.confirmed' : 'setup_guide.withdrawn',
        actorUserId: user.id,
        subjectType: 'setup_guide',
        detail: { key, note: action === 'confirm' ? note : (existing.note ?? null) },
      });
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
    return this.view(user);
  }
}
