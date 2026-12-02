import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type ProjectSummary } from '../api.ts';
import { ABOUT_HREF } from '../about.ts';
import type { Branding } from '../branding.ts';
import type { PersonalDashboard } from '../dashboard.ts';
import { homeQuery } from '../dashboard.ts';
import { DEFAULT_PREFS } from '../prefs.ts';
import { TEST_RELEASE_HREF } from '../release-info.ts';
import { OpsBanner } from '../views/OpsBanner.tsx';
import { reviewItems } from './home.ts';
import { PROJECTS_CHANGED, SHEET_MEDIA, currentMenuHref, menuProjects, pageInert, sideMenuGroups, type MenuContext, type MenuItem, type ProjectFamily } from './menu.ts';
import { PersonMenu } from './PersonMenu.tsx';
import { SideMenu } from './SideMenu.tsx';
import { SpendMeter, TopBar, useSpend } from './TopBar.tsx';

const MENU_ID = 'side-menu';

type MenuData = { reviewCount: number; projects: { items: MenuItem[]; more: boolean } };

/**
 * Reviews' badge and the menu's projects, from one read of the personal dashboard: on load, again on each arrival at Home
 * or Reviews (where the person acts on review items), and when a project is created, duplicated or changes
 * (PROJECTS_CHANGED). A failed read leaves the menu as it was.
 */
function useMenuData(hash: string): MenuData {
  const [data, setData] = useState<MenuData>({ reviewCount: 0, projects: { items: [], more: false } });
  const [changes, setChanges] = useState(0);
  const readFor = useRef(-1);
  const latest = useRef(0);
  useEffect(() => {
    const bump = () => setChanges((n) => n + 1);
    window.addEventListener(PROJECTS_CHANGED, bump);
    return () => window.removeEventListener(PROJECTS_CHANGED, bump);
  }, []);
  useEffect(() => {
    if (readFor.current === changes && hash !== '#/' && hash !== '#/reviews') return;
    readFor.current = changes;
    // Only the latest read is shown. A read is not dropped when the page changes meanwhile (a new project opens at once).
    const mine = ++latest.current;
    // Which projects are sub-projects of which parent comes from the Projects list (D144): without it the menu lists all.
    const family = api.get<{ projects: ProjectSummary[] }>('/projects').then(
      (r): ProjectFamily => new Map(r.projects.map((p) => [p.id, { parentId: p.parent?.id ?? null }])),
      (): ProjectFamily => new Map(),
    );
    Promise.all([api.get<PersonalDashboard>(`/dashboard/me?${homeQuery(DEFAULT_PREFS.home, false)}`), family]).then(
      ([d, f]) => mine === latest.current && setData({ reviewCount: reviewItems(d.needsYou).length, projects: menuProjects(d.projects, f) }),
      () => undefined,
    );
  }, [hash, changes]);
  return data;
}

/** Whether the window is below 900 px (where the open person menu is a sheet), kept in step as it is resized. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(SHEET_MEDIA).matches);
  useEffect(() => {
    const media = window.matchMedia(SHEET_MEDIA);
    const sync = () => setNarrow(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return narrow;
}

/**
 * The signed-in frame of every page (spec 5.2, 6.1, 6.2): side menu, slim top bar, notices, the page and the footer.
 * Below 900 px the side menu is closed behind the Menu button; it closes again on Escape and when the page changes.
 * Below 900 px, while the person menu is open, everything but the top bar is inert (ruling R20).
 */
export function AppShell({
  hash,
  branding,
  userName,
  access,
  onSignOut,
  onSignOutEverywhere,
  children,
}: {
  hash: string;
  branding: Branding | null;
  userName: string;
  access: Omit<MenuContext, 'reviewCount'>;
  onSignOut: () => void;
  onSignOutEverywhere: () => void;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useMenuData(hash);
  const projectHrefs = menu.projects.items.flatMap((i) => (i.href ? [i.href] : []));
  const spend = useSpend(hash, access.isAdmin);
  const [personOpen, setPersonOpen] = useState(false);
  const behind = pageInert(personOpen, useNarrow());

  useEffect(() => setMenuOpen(false), [hash]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      document.getElementById('menu-toggle')?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="shell">
      {/* The address is the page's route, so following "#main" would leave the page: move focus to the content instead. */}
      <a
        className="skip"
        inert={behind}
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      <TopBar
        hash={hash}
        branding={branding}
        menuId={MENU_ID}
        menuOpen={menuOpen}
        onMenu={() => setMenuOpen((o) => !o)}
        spend={<SpendMeter spend={spend} hash={hash} isAdmin={access.isAdmin} className="topbar-spend" outside={access.outside} />}
        person={
          <PersonMenu
            name={userName}
            hash={hash}
            onSignOut={onSignOut}
            onSignOutEverywhere={onSignOutEverywhere}
            extra={<SpendMeter spend={spend} hash={hash} isAdmin={access.isAdmin} className="person-spend" outside={access.outside} />}
            onOpenChange={setPersonOpen}
          />
        }
      />
      <SideMenu
        id={MENU_ID}
        groups={sideMenuGroups({ ...access, reviewCount: menu.reviewCount, projects: menu.projects })}
        current={currentMenuHref(hash, projectHrefs)}
        open={menuOpen}
        inert={behind}
      />
      <div className="shell-body" inert={behind}>
        <OpsBanner hash={hash} isAdmin={access.isAdmin} />
        <div id="main" tabIndex={-1}>{children}</div>
        <footer className="foot">
          <span>Times are shown in UTC+8.</span> <a href={ABOUT_HREF}>About Kainow, its licence and source code</a> <a href={TEST_RELEASE_HREF}>About this test release</a>
        </footer>
      </div>
    </div>
  );
}
