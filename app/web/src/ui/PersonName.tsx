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
      <span className="visually-hidden">{personSpokenName(person)}</span>
    </>
  );
}
