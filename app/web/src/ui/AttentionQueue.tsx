import { useMemo, useState } from 'react';
import { Button } from './Button.tsx';
import type { NeedsYouItem } from '../dashboard.ts';
import { groupAttention } from './attention.ts';
import { AttentionBoxView } from './BoardBoxes.tsx';
import { type AttentionBox, attentionByProject, attentionCounts, itemDate } from './byProject.ts';
import type { Meaning } from './meanings.ts';
import { needsYouBoardColumns, needsYouProjectGroups } from './myBoard.ts';
import { type GroupColumn, ProjectGroups } from './ProjectGroups.tsx';
import { Board } from './TaskBoard.tsx';
import { meaningVar, StatusLabel } from './StatusLabel.tsx';
import { DataTable, type Column } from './DataTable.tsx';

type Row = { item: NeedsYouItem; meaning: Meaning };

function What({ i }: { i: NeedsYouItem }) {
  return <a href={i.link} className="attention-what">{i.label}{i.count && i.count > 1 ? ` (${i.count})` : ''}</a>;
}

const columns: GroupColumn<Row>[] = [
  { header: 'Urgency', kind: 'state', cell: (r) => <StatusLabel meaning={r.meaning} /> },
  { header: 'What', kind: 'head', cell: (r) => <What i={r.item} /> },
  { header: 'Date (UTC+8)', kind: 'date', cell: (r) => itemDate(r.item) },
];

const rows = (p: AttentionBox): Row[] => p.groups.flatMap((g) => g.items.map((item) => ({ item, meaning: g.meaning })));

/** The queue's rows in urgency order (Overdue, Review and decisions, Blocked, Due soon), each keeping its place within its urgency. */
export const attentionRows = (items: NeedsYouItem[]): Row[] => groupAttention(items).flatMap((g) => g.items.map((item) => ({ item, meaning: g.meaning })));
const URGENCY_RANK: Record<string, number> = { overdue: 0, review: 1, blocked: 2, dueSoon: 3 };

const tableColumns: Column<Row>[] = [
  { key: 'urgency', header: 'Urgency', nowrap: true, sortValue: (r) => URGENCY_RANK[r.meaning] ?? 9, cell: (r) => <StatusLabel meaning={r.meaning} /> },
  { key: 'what', header: 'What', rowHeader: true, sortValue: (r) => r.item.label.toLowerCase(), cell: (r) => <What i={r.item} /> },
  { key: 'project', header: 'Project', sortValue: (r) => (r.item.parent ? `${r.item.parent.name} ${r.item.projectName}` : r.item.projectName).toLowerCase(), cell: (r) => (r.item.parent ? `${r.item.parent.name} › ${r.item.projectName}` : r.item.projectName) },
  { key: 'date', header: 'Date (UTC+8)', nowrap: true, sortValue: (r) => r.item.since ?? '', cell: (r) => itemDate(r.item) || 'None' },
];

/** Needs you as one table (D181): urgency, what, project and date, one line each, sortable by any column. */
export function NeedsYouTable({ items, caption = 'Needs you', captionHidden = true }: { items: NeedsYouItem[]; caption?: string; captionHidden?: boolean }) {
  const rows = useMemo(() => attentionRows(items), [items]);
  return <DataTable caption={caption} captionHidden={captionHidden} columns={tableColumns} rows={rows} rowKey={(r) => `${r.item.kind}-${r.item.link}`} empty="Nothing needs you." />;
}

/** Home's Needs you as a board: a column for each urgency that has items, the items under their project's name. */
function NeedsYouBoard({ items }: { items: NeedsYouItem[] }) {
  const columns = useMemo(() => needsYouBoardColumns(items), [items]);
  const keys = useMemo(() => new Map(items.map((i, n) => [i, String(n)] as const)), [items]);
  return (
    <Board<NeedsYouItem>
      label="Needs you"
      columns={columns}
      itemKey={(i) => keys.get(i) ?? i.link}
      renderItem={(i, level) => <AttentionBoxView item={i} level={level} />}
      noun="item"
      groups={(shown) => needsYouProjectGroups(shown)}
      headingLevel={3}
    />
  );
}

/**
 * The Needs you queue. On Home (11a.2 spec 6): a board (`view` "board", the default) or one box per project (`view` "project").
 * Inside one project (`inProject`), one box per urgency.
 */
export function AttentionQueue({ items, empty, inProject, view = 'board' }: { items: NeedsYouItem[]; empty: string; inProject?: boolean; view?: 'board' | 'project' | 'table' }) {
  if (items.length === 0) return <p className="attention-empty">{empty}</p>;
  if (!inProject) {
    if (view === 'board') return <NeedsYouBoard items={items} />;
    if (view === 'table') return <NeedsYouTable items={items} />;
    return <ProjectGroups boxes={attentionByProject(items)} headingLevel={3} label="Needs you" counts={attentionCounts} rows={rows} rowKey={(r, n) => `${r.item.kind}-${r.item.link}-${n}`} columns={columns} />;
  }
  return (
    <div className="attention-queue">
      {groupAttention(items).map((g) => <ProjectAttentionGroup key={g.group} group={g} />)}
    </div>
  );
}

/** How many items of one urgency a project's Overview lists before "Show all" (U07: a Sponsor saw 40 proposals first). */
export const PROJECT_GROUP_SHOWN = 5;

function ProjectAttentionGroup({ group: g }: { group: ReturnType<typeof groupAttention>[number] }) {
  const [all, setAll] = useState(false);
  const shown = all ? g.items : g.items.slice(0, PROJECT_GROUP_SHOWN);
  const more = g.items.length - shown.length;
  return (
    <section className={`attention-group edge-left m-${meaningVar(g.meaning)}`}>
      <h3 className="attention-heading">
        <StatusLabel meaning={g.meaning} word={g.heading} />
        <span className="attention-count">{g.items.length}</span>
      </h3>
      <ul>
        {shown.map((i, n) => (
          <li key={`${i.kind}-${i.projectId}-${n}`}><What i={i} /></li>
        ))}
      </ul>
      {more > 0 && (
        <Button variant="link" onClick={() => setAll(true)}>
          Show all {g.items.length}<span className="visually-hidden"> {g.heading}</span> ({more} more)
        </Button>
      )}
    </section>
  );
}
