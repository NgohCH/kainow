/**
 * A project's contract (D169, contract register design §12, §22.5, §22.6): plain functions over a database client, so
 * project creation and closing can call them inside their own transactions without depending on the contracts module.
 * Every one is a no-op while the register is Off (C133): nothing is written and nobody is told.
 */
import { BadRequestException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { type Viewer, type Visibility, visibilityFor } from './access';
import { writeContractNotice } from './notices';
import { contractNo } from './rules';
import { loadContractSettings } from './settings';

type Db = Pool | PoolClient;

export const CONTRACT_SETTING = 'Contract management must be Required or Not required.';

/** The project's "Contract management" setting: Not required (false) when no row was ever written. */
export async function projectContractRequired(db: Db, projectId: string, lock = false): Promise<boolean> {
  const r = (await db.query<{ required: boolean }>(`SELECT required FROM project_contract_settings WHERE project_id = $1${lock ? ' FOR UPDATE' : ''}`, [projectId])).rows[0];
  return r?.required === true;
}

/** Writes the setting and its history row (previous null for a new project). */
export async function writeProjectContractSetting(
  c: PoolClient,
  projectId: string,
  previous: boolean | null,
  required: boolean,
  actorId: string,
  reason: string | null,
  at: Date,
): Promise<void> {
  await c.query(
    `INSERT INTO project_contract_settings (project_id, required) VALUES ($1, $2) ON CONFLICT (project_id) DO UPDATE SET required = EXCLUDED.required`,
    [projectId, required],
  );
  await c.query(`INSERT INTO project_contract_changes (id, project_id, actor_id, at, reason, previous, next) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
    uuidv7(at.getTime()), projectId, actorId, at, reason, previous === null ? null : JSON.stringify({ required: previous }), JSON.stringify({ required }),
  ]);
}

/**
 * A new project's setting (design §12, §22.6). `input`: `{ required?: boolean }`; absent means the parent's setting for
 * a sub-project, otherwise Not required. Writes the setting, and a history row (reason NULL) when it is Required.
 */
export async function initProjectContract(c: PoolClient, projectId: string, parentId: string | null, input: unknown, actorId: string, at: Date): Promise<void> {
  if (!(await loadContractSettings(c)).enabled) return;
  const src = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  if (input !== undefined && input !== null && (typeof input !== 'object' || Array.isArray(input))) throw new BadRequestException(CONTRACT_SETTING);
  if (src.required !== undefined && typeof src.required !== 'boolean') throw new BadRequestException(CONTRACT_SETTING);
  const required = typeof src.required === 'boolean' ? src.required : parentId !== null ? await projectContractRequired(c, parentId) : false;
  if (required) await writeProjectContractSetting(c, projectId, null, true, actorId, null, at);
  else await c.query(`INSERT INTO project_contract_settings (project_id, required) VALUES ($1, false) ON CONFLICT (project_id) DO NOTHING`, [projectId]);
}

/**
 * At Close, inside its transaction (design §12): for a live "prerequisite" link to a contract that is still open, the
 * contract's owner is told. The contract's conditions are still marked by its handlers.
 */
export async function onProjectClosed(c: PoolClient, projectId: string, at: Date): Promise<void> {
  if (!(await loadContractSettings(c)).enabled) return;
  const { rows } = await c.query<{ id: string; number: number; ownerId: string; name: string }>(
    `SELECT k.id, k.number, k.owner_id AS "ownerId", p.name
       FROM contract_project_links l
       JOIN contracts k ON k.id = l.contract_id
       JOIN projects p ON p.id = l.project_id
       JOIN users u ON u.id = k.owner_id AND u.status = 'active' AND NOT u.outside
      WHERE l.project_id = $1 AND l.unlinked_at IS NULL AND l.relation = 'prerequisite' AND k.status NOT IN ('closed', 'withdrawn')`,
    [projectId],
  );
  for (const r of rows) {
    await writeContractNotice(
      c,
      { userId: r.ownerId, kind: 'contract_reminder', urgent: false, summary: `Project ${r.name}, a prerequisite for ${contractNo(r.number)}, is closed.`, contractId: r.id, obligationId: null },
      at,
    );
  }
}

/** A bell notice about a project's contract, linked to the project (the person may not see the contract). */
export async function writeProjectContractNotice(c: PoolClient, userId: string, projectId: string, summary: string, at: Date): Promise<void> {
  await c.query(
    `INSERT INTO notifications (id, user_id, trigger_id, project_id, kind, urgent, summary, link, created_at, email_off)
     VALUES ($1, $2, NULL, $3, 'contract_link', false, $4, $5, $6, true)`,
    [uuidv7(at.getTime()), userId, projectId, summary, `#/projects/${projectId}`, at],
  );
}

/** What this viewer sees of a contract row now (`visibilityFor`, with the contract's obligation PICs). */
export async function contractVisibility(db: Db, viewer: Viewer, k: { id: string; categoryId: string; ownerId: string; picId: string }): Promise<Visibility> {
  const pics = (await db.query<{ picId: string }>(`SELECT DISTINCT pic_id AS "picId" FROM contract_obligations WHERE contract_id = $1`, [k.id])).rows;
  return visibilityFor(viewer, { categoryId: k.categoryId, ownerId: k.ownerId, picId: k.picId, obligationPicIds: pics.map((p) => p.picId) });
}
