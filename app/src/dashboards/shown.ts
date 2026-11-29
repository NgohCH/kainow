import { POSSIBLE_COPY_TEXT, UNDER_REVIEW_TEXT, possibleCopySql } from '../quarantine/labels';

/** The text a dashboard shows for a record: a cleaned held record shows the existing label, never its text. */
export const shown = (alias: string, kind: 'decision' | 'question' | 'risk' | 'task', column: string): string =>
  `CASE WHEN ${alias}.held_case_id IS NOT NULL THEN '${UNDER_REVIEW_TEXT}'
        WHEN ${possibleCopySql(kind, `${alias}.id`)} THEN '${POSSIBLE_COPY_TEXT}'
        ELSE ${alias}.${column} END`;
