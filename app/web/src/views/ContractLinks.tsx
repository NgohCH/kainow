import type { PageLinkedProject } from '../contracts.ts';

/**
 * The projects linked to this contract. A placeholder: it only lists what the page data holds. Task 10 extends it with
 * "Link a project" and the open link requests (Confirm and Decline).
 */
export function ContractLinks({ projects }: { projects: PageLinkedProject[] }) {
  return (
    <section className="box" aria-labelledby="ct-links">
      <h2 id="ct-links" className="box-title">Linked projects</h2>
      {projects.length === 0 ? (
        <p className="meta">No project is linked to this contract.</p>
      ) : (
        <ul className="plain">
          {projects.map((p) => (
            <li key={p.projectId}>
              <a href={`#/projects/${p.projectId}`}>{p.name}</a>
              {p.relation && <span className="meta"> · {p.relation}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
