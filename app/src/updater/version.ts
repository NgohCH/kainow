/**
 * Release versions: tags are `vMAJOR.MINOR.PATCH`, or `vMAJOR.MINOR.PATCH-rc.N` for a release candidate
 * (D155; 10b spec 4 had said "no pre-releases"). No leading zeros anywhere; N >= 1.
 */
export type Version = { major: number; minor: number; patch: number; rc: number | null };

const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.([1-9]\d*))?$/;

export function parseTag(tag: string): Version | null {
  const m = TAG.exec(tag);
  if (!m) return null;
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const rc = m[4] === undefined ? null : Number(m[4]);
  if (![major, minor, patch, ...(rc === null ? [] : [rc])].every(Number.isSafeInteger)) return null;
  return { major, minor, patch, rc };
}

/** A final release is newer than every candidate of the same X.Y.Z; candidates compare by N numerically. */
export function compareVersions(a: Version, b: Version): -1 | 0 | 1 {
  for (const k of ['major', 'minor', 'patch'] as const) {
    if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  }
  if (a.rc === b.rc) return 0;
  if (a.rc === null) return 1;
  if (b.rc === null) return -1;
  return a.rc < b.rc ? -1 : 1;
}

export const versionString = (v: Version): string =>
  `${v.major}.${v.minor}.${v.patch}${v.rc === null ? '' : `-rc.${v.rc}`}`;

/**
 * True only when `candidate` (a tag) is strictly newer than `running` ('1.2.3' or 'v1.2.3', optionally -rc.N).
 * A candidate that is an rc is offered only to an rc installation of the same X.Y.Z with a smaller N;
 * finals never see candidates. 'unknown' is never older.
 */
export function isNewer(candidate: string, running: string): boolean {
  const c = parseTag(candidate);
  const r = parseTag(running.startsWith('v') ? running : `v${running}`);
  if (!c || !r) return false;
  if (c.rc !== null) {
    return r.rc !== null && c.major === r.major && c.minor === r.minor && c.patch === r.patch && r.rc < c.rc;
  }
  return compareVersions(c, r) === 1;
}
