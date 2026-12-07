import type { ReactNode } from 'react';
import { factsWithValues } from './parts.ts';

/** The content of a DetailLayout's panel: a list of facts (empty ones left out), then actions or other children. */
export function FactsPanel({ facts, children, lead }: { facts: { term: string; value: ReactNode }[]; children?: ReactNode; lead?: ReactNode }) {
  const shown = factsWithValues(facts);
  return (
    <>
      {lead}
      {shown.length > 0 && (
        <dl className="facts">
          {shown.map((f) => (
            <div key={f.term}><dt>{f.term}</dt><dd>{f.value}</dd></div>
          ))}
        </dl>
      )}
      {children}
    </>
  );
}
