import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readReason } from '../common/reason';
import { PG_POOL } from '../db/database.module';
import { TASK_SETTINGS_BOUNDS, TASK_SETTINGS_DEFAULTS, TASK_SETTINGS_KEYS, type TaskSettings, loadTaskSettings, validateTaskSettings } from './task-settings';

const REASON = 'Give a reason for the change (up to 1,000 characters).';

@Injectable()
export class TaskSettingsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** The settings, their defaults and bounds, and the changes made (from the audit trail), newest first. */
  async get() {
    const { rows } = await this.pool.query(
      `SELECT a.id, a.occurred_at AS at, a.detail->>'reason' AS reason, u.display_name AS actor, a.detail->'previous' AS previous, a.detail->'next' AS next
         FROM audit_events a LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.action = 'task_settings.changed' ORDER BY a.occurred_at DESC, a.id DESC`,
    );
    return { settings: await loadTaskSettings(this.pool), defaults: TASK_SETTINGS_DEFAULTS, bounds: TASK_SETTINGS_BOUNDS, changes: rows };
  }

  /** One change under a lock on the single row, with its reason, in one audit event. Nothing is written when nothing changed. */
  async update(user: AuthUser, next: unknown, reasonInput: unknown): Promise<void> {
    const reason = readReason(reasonInput, 'a reason', { refusal: REASON });
    const check = validateTaskSettings(next);
    if (!check.ok) throw new BadRequestException(check.message);
    const value = check.value;
    const at = this.now();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const previous = await loadTaskSettings(client, true);
      const fields = TASK_SETTINGS_KEYS.filter((k) => previous[k] !== value[k]);
      if (fields.length > 0) {
        await client.query(`UPDATE task_settings SET hours_per_day = $1, import_max_rows = $2, updated_by = $3, updated_at = $4 WHERE id`, [
          value.hoursPerDay, value.importMaxRows, user.id, at,
        ]);
        await writeAudit(client, {
          at, action: 'task_settings.changed', actorUserId: user.id, subjectType: 'organisation',
          detail: { fields, reason, previous: previous as unknown as Record<string, unknown>, next: value as unknown as Record<string, unknown> },
        });
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export type { TaskSettings };
