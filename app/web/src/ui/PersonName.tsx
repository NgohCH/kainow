import { Fragment } from 'react';
import { outsideTag, personLabel, personSpokenName, type NamedPerson, type PersonMark } from '../person.ts';

/**
 * A person's name wherever a project names one. An external partner reads "Name · External Partner · domain" in text (never colour
 * alone) and is heard as "Name, external partner, domain"; a person from the organisation is the name alone.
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

/** The mark alone, beside a name the page shows as quoted or stored text; nothing for a person from the organisation. */
export function OutsideMark({ mark }: { mark: PersonMark }) {
  const tag = outsideTag(mark);
  if (!tag) return null;
  return (
    <>
      <span aria-hidden="true">{tag.text}</span>
      <span className="visually-hidden">{tag.spoken}</span>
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
