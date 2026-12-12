/** Email domain helpers for Settings → Email domains (pure, so they can be tested). */

/** What removing an eligible email domain stops, said before the Administrator confirms it. */
export function domainRemovalEffects(domain: string): string {
  const at = `@${domain.replace(/^@/, '')}`;
  return (
    `Addresses ending ${at} will no longer count as part of the organisation. ` +
    `New invitations to them are refused and open invitations to them stop working; ` +
    `people there can no longer start a new project; and colleagues with such an address are treated as outside the organisation. ` +
    `You can add the domain again later.`
  );
}
