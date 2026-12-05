import { BadRequestException, ConflictException } from '@nestjs/common';

export const MILESTONE_NO_SUBTASKS = 'A milestone has no subtasks. Make it an ordinary task first.';
export const MILESTONE_NO_START = 'Milestones have no planned start';
export const MILESTONE_NOT_ON_PARENT = "A parent project's shared items cannot be milestones.";
export const MILESTONE_NO_SUBTASK = 'A subtask cannot be a milestone.';
export const MILESTONE_CHOOSE = 'Choose whether this is a milestone.';
export const MILESTONE_FOR_ACTIONS = 'Only a task can be a milestone.';

/** A milestone is a top-level task with no planned start and no subtasks (D159). */
export function checkMilestone(t: { isMilestone: boolean; depth: number; plannedStart: string | null; hasSubtasks: boolean }): void {
  if (!t.isMilestone) return;
  if (t.depth !== 0) throw new ConflictException(MILESTONE_NO_SUBTASK);
  if (t.hasSubtasks) throw new ConflictException(MILESTONE_NO_SUBTASKS);
  if (t.plannedStart !== null) throw new ConflictException(MILESTONE_NO_START);
}

/** The milestone mark as given: undefined when absent; anything but true or false is refused rather than read as false. */
export function readMilestone(v: unknown): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') throw new BadRequestException(MILESTONE_CHOOSE);
  return v;
}
