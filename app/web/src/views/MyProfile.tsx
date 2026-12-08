import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { todayUtc8 } from '../changes.ts';
import { resetLabel, resetPrefs, type Prefs } from '../prefs.ts';
import { departmentName, endedText, sinceText, untilText, type PastRole, type PersonDepartment, type Profile, type ProfileRole } from '../profile.ts';
import { roleLabel } from '../projects.ts';
import { Box } from '../ui/Box.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { SettingsPage } from '../ui/SettingsPage.tsx';
import { AppearanceChoice, useSaveStatus } from './Customise.tsx';
import { DepartmentForm } from './DepartmentForm.tsx';
import { EmailPreferencesSection } from './EmailAndAway.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

/** Roles come without an id of their own, and the same role can be held twice: each row carries its place in the list. */
type Row<T> = T & { key: number };
const keyed = <T,>(rows: T[]): Row<T>[] => rows.map((r, key) => ({ ...r, key }));

/** My profile (D134): who the person is, their department, their projects and roles now and before, and how Kainow looks for them. */
export function MyProfile({ prefs, ready, failed, onPrefs, orgColour, outside = false }: {
  prefs: Prefs;
  /** False until the saved preferences have loaded: saving then would overwrite them with defaults. */
  ready: boolean;
  /** True when loading the saved preferences failed. */
  failed: boolean;
  onPrefs: (next: Prefs) => Promise<void>;
  orgColour: string | null;
  /** An external partner has no department (spec 4.2): none is shown or offered. */
  outside?: boolean;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { save, status, error: saveFailed } = useSaveStatus(onPrefs);

  // The Notifications page links to `#/me?section=notifications`: open the page at that section. Done once the profile
  // has loaded (or failed), since the boxes drawn then above the section would otherwise push it away (audit L17).
  const scrolled = useRef(false);
  const settled = profile !== null || error !== null;
  useEffect(() => {
    if (!settled || scrolled.current || !window.location.hash.includes('section=notifications')) return;
    scrolled.current = true;
    const h = document.getElementById('my-notifications');
    h?.scrollIntoView();
    h?.focus({ preventScroll: true });
  }, [settled]);
  useEffect(() => {
    api.get<Profile>('/me/profile').then(setProfile, (e) => setError(e instanceof ApiError ? e.message : 'Could not load your profile.'));
  }, []);

  const today = todayUtc8();
  const roleColumns: Column<Row<ProfileRole>>[] = [
    { key: 'project', header: 'Project', sortValue: (r) => r.projectName.toLowerCase(), cell: (r) => (r.canOpen ? <a href={`#/projects/${r.projectId}`}>{r.projectName}</a> : r.projectName) },
    { key: 'role', header: 'Role', sortValue: (r) => roleLabel(r.role), cell: (r) => roleLabel(r.role) },
    { key: 'since', header: 'Since', sortValue: (r) => r.since, cell: (r) => sinceText(r.since, today) },
    // No end date sorts after every date.
    { key: 'until', header: 'Until', sortValue: (r) => r.until ?? '9999-12-31', cell: (r) => untilText(r.until) },
  ];
  const pastColumns: Column<Row<PastRole>>[] = [
    { key: 'project', header: 'Project', sortValue: (r) => r.projectName.toLowerCase(), cell: (r) => r.projectName },
    { key: 'role', header: 'Role', sortValue: (r) => roleLabel(r.role), cell: (r) => roleLabel(r.role) },
    { key: 'ended', header: 'Ended', sortValue: (r) => r.endedOn, cell: (r) => endedText(r.since, r.endedOn) },
  ];

  return (
    <main className="page my-profile">
      <PageHeader title="My profile" intro="Who you are in Kainow, the projects you take part in, your email choices and away dates, and how Kainow looks for you." />
      {error && <Notice tone="error">{error}</Notice>}
      {!profile && !error && <p role="status" className="loading">Loading…</p>}
      {profile && (
        <SettingsPage
          glance={
            <>
              <Box>
                <dl className="facts">
                  <dt>Name</dt><dd>{profile.name}</dd>
                  <dt>Email</dt><dd>{profile.email}</dd>
                  {!outside && <><dt>Department</dt><dd>{departmentName(profile.department)}</dd></>}
                </dl>
              </Box>
              <DataTable caption="Projects and roles" columns={roleColumns} rows={keyed(profile.roles)} rowKey={(r) => String(r.key)} empty="You have no role in any project now." />
              <DataTable caption="Past roles" columns={pastColumns} rows={keyed(profile.pastRoles)} rowKey={(r) => String(r.key)} empty="No past roles." />
            </>
          }
          settings={outside ? [] : [
            {
              key: 'department',
              title: 'Department',
              current: <p className="meta">{departmentName(profile.department)}</p>,
              form: (close) => (
                <DepartmentForm
                  held={profile.department}
                  label="Your department"
                  save={async (departmentId) => {
                    const r = await api.put<{ department: PersonDepartment | null }>('/me/department', { departmentId });
                    setProfile({ ...profile, department: r.department });
                  }}
                  onDone={close}
                />
              ),
            },
          ]}
        />
      )}
      {/* Email choices and away dates (U12): moved here from the Notifications page, which links to this section. */}
      <section aria-labelledby="my-notifications" className="settings-area" id="notifications">
        <h2 id="my-notifications" tabIndex={-1}>Notifications</h2>
        <EmailPreferencesSection />
      </section>
      <section aria-labelledby="my-appearance" className="settings-area">
        <h2 id="my-appearance">Appearance</h2>
        <Box>
          <p className="hint">These choices change only how Kainow looks for you. They are saved as you make them.</p>
          {failed && !ready && <Notice tone="error">Your saved preferences have not loaded, so they cannot be changed now. Reload the page to try again.</Notice>}
          <fieldset className="plain-fieldset" disabled={!ready}>
            <div className="stack">
              <AppearanceChoice prefs={prefs} orgColour={orgColour} save={save} name="my-profile" />
              {/* D179: on by default. The keys only move between pages; none acts on a record. */}
              <label className="check">
                <input type="checkbox" checked={prefs.keys?.navigation !== false} onChange={(e) => save({ ...prefs, keys: { navigation: e.target.checked } })} />
                Keyboard keys for moving between pages: G then H for Home, Ctrl+K or / to go to a page, project or task, ? to list them all
              </label>
              <div className="actions">
                {/* Puts back the Home page's starting arrangement too (11a.5 spec section 8). */}
                <Button type="button" onClick={() => save(resetPrefs(prefs, ['appearance', 'home']))}>{resetLabel(['appearance', 'home'])}</Button>
              </div>
            </div>
          </fieldset>
          {saveFailed ? <Notice tone="error">{status}</Notice> : <p role="status" className="meta">{status}</p>}
        </Box>
      </section>
    </main>
  );
}
