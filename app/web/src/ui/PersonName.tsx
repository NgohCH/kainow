import { Fragment } from 'react';
import { personLabel, personSpokenName, type NamedPerson } from '../person.ts';

/**
 * A person's name wherever a project names one. An outside member reads "Name · Outside · domain" in text (never colour
 * alone) and is heard as "Name, outside member, domain"; a person from the organisation is the name alone.
 */
export function PersonName({ person }: { person: NamedPerson }) {
  if (person.outside !== true) return <>{person.displayName}</>;
  return (
    <>
      <span aria-hidden="true">{personLabel(person)}</span>
      {' '}
      <span className="visually-hidden">{personSpokenName(person)}</span>
    </>
  );
}

/** Names joined by commas, each carrying its mark; `empty` when there are none. */
export function PersonList({ people, empty }: { people: readonly NamedPerson[]; empty: string }) {
  if (people.length === 0) return <>{empty}</>;
  return (
    <>
      {people.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && ', '}
          <PersonName person={p} />
        </Fragment>
      ))}
    </>
  );
}
