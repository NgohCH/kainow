import { Fragment } from 'react';
import { type AttentionFacts, type AttentionKey, attentionParts, nothingLine } from '../attentionStatement.ts';
import { StatusLabel } from './StatusLabel.tsx';

/**
 * The project attention statement (D177, option A): "! Needs attention: 5 overdue tasks, 2 significant risks." with each
 * part linking to the list behind it where `links` gives one, or "Nothing needs attention." as plain text with no status
 * label. Shown at the top of a project's Overview, in each Leadership row and in each Home "My projects" row.
 */
export function AttentionLine({ facts, links = {}, as: Tag = 'p', className }: { facts: AttentionFacts; links?: Partial<Record<AttentionKey, string>>; as?: 'p' | 'span'; className?: string }) {
  const parts = attentionParts(facts);
  if (parts.length === 0) return <Tag className={['attention-line', 'meta', className].filter(Boolean).join(' ')}>{nothingLine(facts)}</Tag>;
  return (
    <Tag className={['attention-line', className].filter(Boolean).join(' ')}>
      <StatusLabel meaning="attention" word="Needs attention" />
      {/* The badge is the label; the colon is for screen readers, so the sentence reads as one. */}
      <span className="visually-hidden">:</span>{' '}
      {parts.map((p, i) => (
        <Fragment key={p.key}>
          {i > 0 && ', '}
          {links[p.key] ? <a href={links[p.key]}>{p.words}</a> : p.words}
        </Fragment>
      ))}
      .
    </Tag>
  );
}
