import { ConflictException } from '@nestjs/common';

export const MILESTONE_NO_SUBTASKS = 'A milestone has no subtasks. Make it an ordinary task first.';
export const MILESTONE_NO_START = 'Milestones have no planned start';
export const MILESTONE_NOT_ON_PARENT = "A parent project's shared items cannot be milestones.";
export const MILESTONE_FOR_ACTIONS = 'Only a task can be a milestone.';

/** A milestone is a top-level task with no planned start and no subtasks (D159). */
export function checkMilestone(t: { isMilestone: boolean; depth: number; plannedStart: string | null; hasSubtasks: boolean }): void {
  if (!t.isMilestone) return;
  if (t.depth !== 0 || t.hasSubtasks) throw new ConflictException(MILESTONE_NO_SUBTASKS);
  if (t.plannedStart !== null) throw new ConflictException(MILESTONE_NO_START);
}
