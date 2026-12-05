/**
 * The one line naming an import (D161). "N tasks" always counts the import's tasks, never its subtask rows: the
 * Proposals tab gives the tasks in the import, Needs you, Reviews and the Work tab the tasks still waiting.
 */
const tasks = (n: number): string => `${n} task${n === 1 ? '' : 's'}`;

/** "Imported from tasks.xlsx · 48 tasks": the import as made. */
export const importLabel = (fileName: string, n: number): string => `Imported from ${fileName} · ${tasks(n)}`;

/** "Imported from tasks.xlsx · 46 tasks waiting": what is still waiting in it. */
export const importWaitingLabel = (fileName: string, n: number): string => `Imported from ${fileName} · ${tasks(n)} waiting`;
