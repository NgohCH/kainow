import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { KIND_LABEL, type PassedOnLesson, boxHeading, fromLine } from '../lessons.ts';
import { Button } from '../ui/Button.tsx';
import { Box } from '../ui/Box.tsx';

/**
 * The New project panel's box of lessons passed on from earlier projects of the chosen type (D165). It shows each
 * lesson's kind, its words and where it came from, and nothing else of that project: no links and no people.
 * Nothing shows when there are none, or while no type is chosen.
 */
export function NewProjectLessons({ typeId, typeName }: { typeId: string; typeName: string | undefined }) {
  const [shown, setShown] = useState<{ typeId: string; total: number; lessons: PassedOnLesson[]; all: boolean } | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [typeId]);
  useEffect(() => {
    if (!typeId) return;
    let stale = false;
    api.get<{ total: number; lessons: PassedOnLesson[] }>(`/lessons/passed-on?type=${encodeURIComponent(typeId)}${all ? '&all=1' : ''}`).then(
      (r) => !stale && setShown({ typeId, ...r, all }),
      () => !stale && setShown(null),
    );
    return () => {
      stale = true;
    };
  }, [typeId, all]);
  if (!typeId || !typeName || !shown || shown.typeId !== typeId || shown.total === 0) return null;
  return (
    <Box labelledBy="new-project-lessons" aria-live="polite">
      <h3 id="new-project-lessons" className="box-title">{boxHeading(typeName)}</h3>
      <ul className="plain stack">
        {shown.lessons.map((l) => (
          <li key={l.id}>
            <strong>{KIND_LABEL[l.kind]}:</strong> {l.text} <span className="meta">({fromLine(l.projectName, l.closedOn)})</span>
          </li>
        ))}
      </ul>
      {!shown.all && shown.total > shown.lessons.length && (
        <Button type="button" onClick={() => setAll(true)}>Show all ({shown.total})</Button>
      )}
    </Box>
  );
}
