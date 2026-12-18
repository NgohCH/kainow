import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, api, onSessionEnded, serverNow, setCsrfToken, type User } from './api.ts';
import { SESSION_ENDED, createActivitySender, nextIdleStep } from './idle.ts';
import { IDLE_WARNING_ID, IdleWarning } from './views/IdleWarning.tsx';
import { type Branding, memberOf } from './branding.ts';
import { NEW_CODE_SENT, NOTICE_NOT_SAVED, NO_METHOD_MESSAGE, resendHint, resendWaitSeconds, SECOND_CHECK_NOTICE, failureMessage, hashFailure, mustShowSecondCheckNotice, providerUrl, safeReturnTo, signInChoices, signedInTarget, type Provider, type SignInContext, type SignInOptions } from './signIn.ts';
import { Invitation } from './views/Invitation.tsx';
import { Letterhead, LogoImage } from './views/Letterhead.tsx';
import { DeletedItemPage } from './views/DeletedItems.tsx';
import { NoteDetail } from './views/NoteDetail.tsx';
import { BeingSetUp, Onboarding } from './views/Onboarding.tsx';
import { Setup } from './views/Setup.tsx';
import { ProjectPage, RunInProject, type ProjectView } from './views/ProjectPage.tsx';
import { Notifications } from './views/Notifications.tsx';
import { Projects } from './views/Projects.tsx';
import { Home } from './views/Home.tsx';
import { MyTasks } from './views/MyTasks.tsx';
import { NeedsYou } from './views/NeedsYou.tsx';
import { isHomeAddress, parseRoute } from './route.ts';
import { Reviews } from './views/Reviews.tsx';
import { isSearchHash, Search } from './views/Search.tsx';
import { MyProfile } from './views/MyProfile.tsx';
import { TEST_RELEASE_HREF } from './release-info.ts';
import { Thread } from './views/Thread.tsx';
import { answerIdFromHash } from './assist.ts';
import { parseThreadHash } from './discussion.ts';
import type { ContractsMe } from './contracts.ts';
import { OpsBanner, ProtectiveLine } from './views/OpsBanner.tsx';
import { parseHistoryHash } from './ui/home.ts';
import { AppShell } from './ui/AppShell.tsx';
import { PROFILE_HREF } from './ui/menu.ts';
import { parseNoteHash, parseRunHash } from './proposalLinks.ts';
import { parseDuplicateHash } from './duplicate.ts';
import { leaveGuard } from './ui/leaveGuard.ts';
import { parseSetupHash } from './projectSetup.ts';
import { parseProjectHash } from './ui/projectTabs.ts';
import { DEFAULT_PREFS, applyAppearance, createPrefsSaver, type Prefs } from './prefs.ts';
import { ABOUT_HREF } from './about.ts';
import { About, AboutSignedOut } from './views/About.tsx';
import { useGoLiveSummary } from './views/goLiveSummary.ts';
import { GUIDE_HREF, showBackLink } from './setupGuide.ts';
import { Notice } from './ui/Notice.tsx';
import { Button } from './ui/Button.tsx';
import { StatusRegion } from './ui/StatusRegion.tsx';
import { Box } from './ui/Box.tsx';
import { SummaryPage } from './views/SummaryView.tsx';
import { Departments, Domains } from './views/Organisation.tsx';
import { OrganisationScreen } from './views/OrganisationProfile.tsx';
import { SecurityReviewPage } from './views/SecurityReview.tsx';
import { ApprovalSettings } from './views/ApprovalSettings.tsx';
import { Deliveries } from './views/Deliveries.tsx';
import { NotificationsSettings } from './views/NotificationSettings.tsx';
import { MyAiUsage } from './views/AiUsage.tsx';
import { CasePage } from './views/HeldReview.tsx';
import { StageTemplates } from './views/StageTemplates.tsx';
import { ViewSlot, lazyView } from './lazyView.tsx';

// Loaded the first time they are opened (lazyView.tsx): screens for Administrators, and registers most people never open.
const EscalatedFeedback = lazyView(() => import('./views/EscalatedFeedback.tsx').then((m) => m.EscalatedFeedback));
const People = lazyView(() => import('./views/People.tsx').then((m) => m.People));
const GoLive = lazyView(() => import('./views/GoLive.tsx').then((m) => m.GoLive));
const AiAdmin = lazyView(() => import('./views/AiAdmin.tsx').then((m) => m.AiAdmin));
const TestRelease = lazyView(() => import('./views/TestRelease.tsx').then((m) => m.TestRelease));
const Leadership = lazyView(() => import('./views/Leadership.tsx').then((m) => m.Leadership));
const LeadershipGrants = lazyView(() => import('./views/LeadershipGrants.tsx').then((m) => m.LeadershipGrants));
const AccessSettings = lazyView(() => import('./views/AccessSettings.tsx').then((m) => m.AccessSettings));
const ContractAdmin = lazyView(() => import('./views/ContractAdmin.tsx').then((m) => m.ContractAdmin));
const ContractPage = lazyView(() => import('./views/ContractPage.tsx').then((m) => m.ContractPage));
const Contracts = lazyView(() => import('./views/Contracts.tsx').then((m) => m.Contracts));
const ContractUpload = lazyView(() => import('./views/ContractUpload.tsx').then((m) => m.ContractUpload));
const TaskSettings = lazyView(() => import('./views/TaskSettings.tsx').then((m) => m.TaskSettings));
const SignInSettings = lazyView(() => import('./views/SignInSettings.tsx').then((m) => m.SignInSettings));
const Analytics = lazyView(() => import('./views/Analytics.tsx').then((m) => m.Analytics));
const StorageSettings = lazyView(() => import('./views/StorageSettings.tsx').then((m) => m.StorageSettings));
const ReportTypes = lazyView(() => import('./views/ReportTypes.tsx').then((m) => m.ReportTypes));
const Operations = lazyView(() => import('./views/Operations.tsx').then((m) => m.Operations));
const DuplicateProject = lazyView(() => import('./views/DuplicateProject.tsx').then((m) => m.DuplicateProject));
const ProjectSetup = lazyView(() => import('./views/ProjectSetup.tsx').then((m) => m.ProjectSetup));
const SettingsHub = lazyView(() => import('./views/SettingsHub.tsx').then((m) => m.SettingsHub));
const Definitions = lazyView(() => import('./views/Definitions.tsx').then((m) => m.Definitions));
const ResourceAdmin = lazyView(() => import('./views/ResourceAdmin.tsx').then((m) => m.ResourceAdmin));
const ResourceCatalogue = lazyView(() => import('./views/ResourceCatalogue.tsx').then((m) => m.ResourceCatalogue));
const SetupGuide = lazyView(() => import('./views/SetupGuide.tsx').then((m) => m.SetupGuide));

function useHash(): string {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export function go(path: string, opts?: { replace?: boolean }): void {
  // `replace` swaps the current history entry (still a same-page hash change, so the page re-renders): Back skips it.
  if (opts?.replace) window.location.replace(window.location.href.split('#')[0] + path);
  else window.location.hash = path;
}

/** The providers' own marks, on a plain button as their branding rules ask. Decorative: the words beside them name the provider. */
function ProviderMark({ provider }: { provider: Provider }) {
  return provider === 'microsoft' ? (
    <svg className="provider-mark" viewBox="0 0 21 21" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  ) : (
    <svg className="provider-mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#ea4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285f4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
      <path fill="#fbbc05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z" />
      <path fill="#34a853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

export function SignIn({
  onSignedIn,
  embedded = false,
  branding = null,
  initialEmail = '',
  intro,
  context = embedded ? 'invitation' : 'normal',
  outsideInvitation = false,
  notice,
}: {
  onSignedIn: (u: User) => void;
  embedded?: boolean;
  branding?: Branding | null;
  initialEmail?: string;
  intro?: string;
  context?: SignInContext;
  /** An invitation to an outside address: no emailed code is offered. */
  outsideInvitation?: boolean;
  /** Said above the form as a status (the session ended). */
  notice?: string;
}) {
  // Inside another page (the invitation page) the form is a section with a level-two heading, not a second main landmark.
  const Heading = embedded ? 'h2' : 'h1';
  const hash = useHash();
  const onSignInPage = !embedded && context === 'normal';
  // A sign-in that failed at the provider lands here with the reason in the address (spec 6.2).
  const failed = onSignInPage ? hashFailure(hash) : null;
  const [options, setOptions] = useState<SignInOptions | null>(null);
  const [optionsRead, setOptionsRead] = useState(false);
  useEffect(() => {
    api.get<SignInOptions>('/auth/sign-in-options').then(setOptions, () => setOptions(null)).finally(() => setOptionsRead(true));
  }, []);
  const choices = signInChoices(options, context, { outside: outsideInvitation });
  const providers = choices.filter((c) => c.kind !== 'email');
  const emailChoice = choices.some((c) => c.kind === 'email');
  // Where a provider sign-in returns to: the page that was asked for (an invitation, say), never the sign-in page itself.
  const returnTo = hashFailure(hash) !== null || hash.startsWith('#/signed-in') ? '#/' : hash;

  const [step, setStep] = useState<'choose' | 'email' | 'code'>('choose');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A new error is announced and, as it is the thing to act on, takes focus; after a wrong code the field is selected to retype over.
  const errorRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const [wrongCode, setWrongCode] = useState(0);
  useEffect(() => {
    if (!error) return;
    if (wrongCode > 0 && codeRef.current) {
      codeRef.current.focus();
      codeRef.current.select();
    } else errorRef.current?.focus();
  }, [error, wrongCode]);
  // With nothing but the emailed code to offer the form shows at once; until the options are read, nothing is guessed.
  const current: 'wait' | 'none' | 'link' | 'choose' | 'email' | 'code' =
    failed === 'link_code' ? 'link' : !optionsRead ? 'wait' : choices.length === 0 ? 'none' : step === 'choose' && providers.length === 0 ? 'email' : step;
  const refused = failed && failed !== 'link_code' ? failureMessage(failed) : null;

  // "Send a new code" waits out the server's one-minute gap between codes; the hint beside it says how long is left.
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [resent, setResent] = useState(false);
  const [tick, setTick] = useState(() => Date.now());
  const resendWait = sentAt === null ? 0 : resendWaitSeconds(sentAt, tick);
  useEffect(() => {
    if (current !== 'code' || resendWait <= 0) return;
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [current, resendWait > 0]);

  async function requestCode(e: FormEvent) {
    e.preventDefault();
    await sendCode(false);
  }

  async function sendCode(again: boolean) {
    setBusy(true);
    setError(null);
    setWrongCode(0);
    try {
      await api.post('/auth/request-code', { email });
      const now = Date.now();
      setSentAt(now);
      setTick(now);
      setResent(again);
      if (again) setCode('');
      setStep('code');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ user: User; csrfToken: string | null }>('/auth/verify', { email, code: code.trim() });
      setCsrfToken(r.csrfToken);
      onSignedIn(r.user);
    } catch (err) {
      setWrongCode((n) => n + 1);
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  // The one-time proof of the address, after a first provider sign-in (spec 7): answers like /auth/verify.
  async function verifyLink(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ user: User; csrfToken: string | null; returnTo?: string }>('/auth/oidc/link-code', { code: code.trim() });
      setCsrfToken(r.csrfToken);
      // Back to the page the sign-in started from (an invitation, say).
      go(safeReturnTo(r.returnTo));
      onSignedIn(r.user);
    } catch (err) {
      setWrongCode((n) => n + 1);
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const codeField = (
    <label>
      Sign-in code
      <input
        ref={codeRef}
        className="code"
        required
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
    </label>
  );

  const body = (
    <>
      {branding && !embedded ? (
        <>
          <LogoImage branding={branding} place="signIn" />
          <Heading className="org-heading">{branding.name}</Heading>
          <p className="signin-to">Sign in to Kainow</p>
        </>
      ) : (
        <Heading className={embedded ? 'box-title' : 'wordmark'}>{embedded ? 'Sign in to answer' : 'Kainow'}</Heading>
      )}
      {notice && <Notice tone="info">{notice}</Notice>}
      <p className="lede">{intro ?? 'Turn meeting notes into decisions and actions you have checked against the page.'}</p>
      {!embedded && <ProtectiveLine />}
      {refused && <Notice tone="error">{refused}</Notice>}
      {current === 'wait' && <p className="loading" role="status">Loading</p>}
      <StatusRegion>{current === 'none' && <p>{NO_METHOD_MESSAGE}</p>}</StatusRegion>
      {current === 'choose' && (
        <div className="stack sign-in-choices">
          {providers.map((c) => (
            <a key={c.kind} className="provider-button" href={api.url(providerUrl(c.kind as Provider, returnTo))}>
              <ProviderMark provider={c.kind as Provider} />
              {c.label}
            </a>
          ))}
          {emailChoice && (
            <button type="button" className="provider-button" onClick={() => setStep('email')}>
              Sign in with an emailed code
            </button>
          )}
        </div>
      )}
      {current === 'link' && (
        <form onSubmit={verifyLink} className="stack">
          <p role="status">{failureMessage('link_code')} It works once and expires in 10 minutes.</p>
          {codeField}
          {error && <Notice tone="error" focusRef={errorRef}>{error}</Notice>}
          <Button type="submit" variant="main" disabled={busy}>Sign in</Button>
          <a href="#/">Start again</a>
        </form>
      )}
      {current === 'email' && (
        <form onSubmit={requestCode} className="stack">
          <label>
            Work email
            <input type="email" required autoFocus={!refused} autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <Notice tone="error" focusRef={errorRef}>{error}</Notice>}
          <Button type="submit" variant="main" disabled={busy}>Email me a sign-in code</Button>
          {providers.length > 0 && (
            <Button variant="quiet" onClick={() => { setStep('choose'); setError(null); }}>
              Choose another way to sign in
            </Button>
          )}
        </form>
      )}
      {current === 'code' && (
        <form onSubmit={verify} className="stack">
          <p>If {email} has an account, a 6-digit code is on its way. It works once and expires in 10 minutes.</p>
          {codeField}
          {error && <Notice tone="error" focusRef={errorRef}>{error}</Notice>}
          <Button type="submit" variant="main" disabled={busy}>Sign in</Button>
          <StatusRegion>{resent && <p>{NEW_CODE_SENT}</p>}</StatusRegion>
          {/* Stays focusable while it waits, so the hint is read with it; a press before then does nothing. */}
          <Button
            variant="quiet"
            aria-disabled={busy || resendWait > 0}
            aria-describedby={resendWait > 0 ? 'resend-hint' : undefined}
            onClick={() => { if (!busy && resendWait <= 0) void sendCode(true); }}
          >
            Send a new code
          </Button>
          {resendWait > 0 && <p id="resend-hint" className="hint">{resendHint(resendWait)}</p>}
          <Button variant="quiet" onClick={() => { setStep('email'); setCode(''); setError(null); setResent(false); }}>
            Use a different email
          </Button>
        </form>
      )}
    </>
  );
  // Embedded (a link opened while signed out), it is a Box in the page; on its own, the sign-in card.
  return embedded ? <Box className="signin" label="Sign in">{body}</Box> : <AuthFrame><main className="signin auth-card">{body}</main></AuthFrame>;
}

/**
 * The first-sign-in notice of an external partner (spec 6.5): shown until they dismiss it, then remembered in their
 * preferences so it never comes back.
 */
function SecondCheckNotice({ onDismiss }: { onDismiss: () => void }) {
  return (
    <section className="ops-banner second-check-notice" aria-label="Keep your account safe">
      <p>{SECOND_CHECK_NOTICE}</p>
      <Button onClick={onDismiss}>Got it</Button>
    </section>
  );
}

/**
 * The frame of the pages seen before sign-in (sign-in, the setup link, an invitation): no side menu, a band in the
 * installation's scheme colour (Red, or the organisation's colour) and the page in one box on it (spec 7.10).
 */
export function AuthFrame({ children, about = true }: { children: ReactNode; about?: boolean }) {
  return (
    <div className="auth-frame">
      <div className="auth-band" aria-hidden="true" />
      {children}
      {/* The licence and the offer of source code (AGPL-3.0 section 13) are reachable before sign-in too. */}
      {about && (
        <footer className="foot auth-foot">
          <a href={ABOUT_HREF}>About Kainow, its licence and source code</a>
        </footer>
      )}
    </div>
  );
}

export function App() {
  const hash = useHash();
  // The page without its query: the lists Home's numbers open read their filters from the query (11a.5 spec 7).
  const path = parseRoute(hash).path;
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [branding, setBranding] = useState<Branding | null>(null);
  const [brandingRead, setBrandingRead] = useState(false);

  // The organisation's name and logos (Kainow's own until setup is finished). Public, so the sign-in page has them.
  const loadBranding = useCallback(() => {
    api.get<Branding>('/organisation/branding').then(setBranding, () => setBranding(null)).finally(() => setBrandingRead(true));
  }, []);
  useEffect(loadBranding, [loadBranding]);

  // The browser tab shows the square logo (or Kainow's) and the organisation's name.
  useEffect(() => {
    if (!branding) return;
    document.title = branding.name === 'Kainow' ? 'Kainow' : `${branding.name} · Kainow`;
    let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!icon) {
      icon = document.createElement('link');
      icon.rel = 'icon';
      document.head.appendChild(icon);
    }
    icon.href = api.url(branding.places.tab.url);
  }, [branding]);

  useEffect(() => {
    api.get<{ user: User; csrfToken: string | null }>('/auth/me').then(
      (r) => {
        setCsrfToken(r.csrfToken);
        setUser(r.user);
      },
      () => setUser(null),
    );
  }, []);

  // The provider's callback lands on #/signed-in: once the session is read, go on to the page asked for (re-checked here).
  const landing = signedInTarget(hash);
  useEffect(() => {
    if (landing !== null && user !== undefined) go(user ? landing : '#/');
  }, [landing, user]);

  // Until the organisation is set up the server refuses everything below; it is read once setup is finished.
  const member = memberOf(user, brandingRead, branding);

  // Personal display preferences: loaded once signed in, saved at once on each change, and applied to <html>.
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [prefsFailed, setPrefsFailed] = useState(false);
  // The first-sign-in notice: closed for this visit once dismissed, whether or not saving that succeeded.
  const [noticeSeen, setNoticeSeen] = useState<'no' | 'seen' | 'unsaved'>('no');
  // A different person signing in without a reload sees the notice afresh.
  useEffect(() => setNoticeSeen('no'), [user?.id]);
  const saver = useRef(createPrefsSaver((next) => api.put<Prefs>('/me/preferences', next), setPrefs)).current;
  useEffect(() => {
    setPrefsLoaded(false);
    setPrefsFailed(false);
    if (!member) {
      saver.loaded(DEFAULT_PREFS);
      return;
    }
    let stale = false;
    api.get<Prefs>('/me/preferences').then(
      (p) => {
        if (stale) return;
        saver.loaded(p);
        setPrefsLoaded(true);
      },
      () => !stale && setPrefsFailed(true),
    );
    return () => {
      stale = true;
    };
  }, [member, saver]);
  useEffect(() => applyAppearance(prefs, branding?.colour ?? null), [prefs, branding]);
  const savePrefs = saver.save;

  // D173: while the go-live checklist is open, Administrators see the Setup guide in the side menu.
  const goLiveOpen = useGoLiveSummary(!!member && user?.role === 'enterprise_administrator') !== null;

  // A designated security reviewer gets the Security review page; for anyone else the link stays hidden.
  const [reviewer, setReviewer] = useState(false);
  useEffect(() => {
    if (!member) return setReviewer(false);
    api.get<{ reviewer: boolean }>('/security/me').then((r) => setReviewer(r.reviewer), () => setReviewer(false));
  }, [member]);

  // "Leadership" shows only for someone holding an Active leadership grant.
  const [hasGrant, setHasGrant] = useState(false);
  // Until it is known, Leadership's address does not yet say "You can't open that page".
  const [grantRead, setGrantRead] = useState(false);
  useEffect(() => {
    if (!member) return setHasGrant(false);
    setGrantRead(false);
    let stale = false;
    api.get<{ hasGrant: boolean }>('/leadership/me').then((r) => !stale && setHasGrant(r.hasGrant), () => !stale && setHasGrant(false)).finally(() => !stale && setGrantRead(true));
    return () => {
      stale = true;
    };
  }, [member, path === '#/leadership']);

  // "Contracts" shows only while the register is On and this person may see it (GET /contracts/me).
  const [contractsMe, setContractsMe] = useState<ContractsMe | null>(null);
  const [contractsRead, setContractsRead] = useState(false);
  const onContractsPage = path === '#/contracts' || path.startsWith('#/contracts/');
  useEffect(() => {
    if (!member) return setContractsMe(null);
    setContractsRead(false);
    let stale = false;
    api.get<ContractsMe>('/contracts/me').then((r) => !stale && setContractsMe(r), () => !stale && setContractsMe(null)).finally(() => !stale && setContractsRead(true));
    return () => {
      stale = true;
    };
  }, [member, onContractsPage]);

  // "Resource catalogue" shows for the Administrator and for people the Administrator named as catalogue maintainers.
  const [maintainer, setMaintainer] = useState(false);
  const [maintainerRead, setMaintainerRead] = useState(false);
  useEffect(() => {
    if (!member) return setMaintainer(false);
    setMaintainerRead(false);
    let stale = false;
    api.get<{ maintainer: boolean }>('/resources/catalogue/me').then((r) => !stale && setMaintainer(r.maintainer), () => !stale && setMaintainer(false)).finally(() => !stale && setMaintainerRead(true));
    return () => {
      stale = true;
    };
  }, [member]);

  // --- The idle timeout (D166 item 1) ---
  // The server decides when the session ends; the page sends the person's own input as activity (never background polling),
  // warns two minutes before, and shows the sign-in page, on the same address, when the session ended (by timer or by a 401).
  const [sessionEnded, setSessionEnded] = useState(false);
  const [idleOn, setIdleOn] = useState(false);
  const [warningEndsAt, setWarningEndsAt] = useState<number | null>(null);
  const [stayBusy, setStayBusy] = useState(false);
  const [stayFailed, setStayFailed] = useState(false);
  const warningOpen = useRef(false);
  warningOpen.current = warningEndsAt !== null;
  const loop = useRef<() => void>(() => undefined);
  // A deliberate sign-out never shows "Your session ended", and nothing here runs inside a state updater.
  const userRef = useRef<User | null | undefined>(undefined);
  userRef.current = user;
  const signingOut = useRef(false);
  const endSession = useCallback(() => {
    if (!userRef.current || signingOut.current) return;
    userRef.current = null;
    setWarningEndsAt(null);
    setCsrfToken(null);
    setSessionEnded(true);
    setUser(null);
  }, []);
  useEffect(() => {
    if (!user) {
      setIdleOn(false);
      setWarningEndsAt(null);
      return;
    }
    setSessionEnded(false);
    signingOut.current = false;
    let stopped = false;
    let runId = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(run, Math.max(0, ms));
    };
    // Reads when the session ends (it never counts as activity) and decides: wait, warn or end. Read again just before the
    // warning is due, so a tab used meanwhile elsewhere moves the time.
    async function run() {
      if (stopped) return;
      // One loop at a time: a new run cancels the timer and makes any read still in flight ignore its answer.
      clearTimeout(timer);
      const mine = ++runId;
      let idleEndsAt: string | null;
      try {
        idleEndsAt = (await api.get<{ idleEndsAt: string | null }>('/auth/session')).idleEndsAt;
      } catch (e) {
        if (stopped || mine !== runId) return;
        if (e instanceof ApiError && e.status === 401) return endSession();
        return later(30_000);
      }
      if (stopped || mine !== runId) return;
      setIdleOn(idleEndsAt !== null);
      if (idleEndsAt === null) return setWarningEndsAt(null);
      const end = Date.parse(idleEndsAt);
      // Everything is measured by the server's clock (the Date header of this very answer), then waited out on this one.
      const step = nextIdleStep(serverNow(), end);
      if (step.kind === 'ended') return endSession();
      if (step.kind === 'wait') {
        setWarningEndsAt(null);
        return later(step.at - serverNow());
      }
      setWarningEndsAt(step.endsAt);
      later(Math.min(15_000, end - serverNow()));
    }
    loop.current = run;
    const wake = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', wake);
    run();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [user?.id, endSession]);
  useEffect(() => onSessionEnded(() => user && endSession()), [user, endSession]);
  // Only the person's own input counts, and only while the idle limit is on.
  useEffect(() => {
    if (!user || !idleOn) return;
    const sender = createActivitySender(() => api.post<void>('/auth/activity'), Date.now);
    // Input anywhere counts, inside side panels and other dialogs too (the listener is on the window, in the capture phase).
    // Only input on the warning itself does not: that is answered by "Stay signed in".
    const onInput = (e: Event) => {
      if (warningOpen.current && e.target instanceof Node && document.getElementById(IDLE_WARNING_ID)?.contains(e.target)) return;
      sender.input();
    };
    const events = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
    for (const ev of events) window.addEventListener(ev, onInput, { capture: true, passive: true });
    return () => {
      for (const ev of events) window.removeEventListener(ev, onInput, { capture: true });
    };
  }, [user?.id, idleOn]);
  const stay = useCallback(async () => {
    setStayBusy(true);
    setStayFailed(false);
    try {
      await api.post('/auth/activity');
      setWarningEndsAt(null);
      loop.current();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) endSession();
      else setStayFailed(true);
    } finally {
      setStayBusy(false);
    }
  }, [endSession]);

  const signOut = useCallback(async () => {
    if (!leaveGuard.mayLeave()) return;
    signingOut.current = true;
    await api.post('/auth/logout').catch(() => undefined);
    setUser(null);
    go('#/');
  }, []);

  // Ends every session of this person, on every device (V1.0 sign-in rules §7).
  const signOutEverywhere = useCallback(async () => {
    if (!leaveGuard.mayLeave()) return;
    signingOut.current = true;
    await api.post('/auth/logout-all').catch(() => undefined);
    setUser(null);
    go('#/');
  }, []);

  if (user === undefined || (user !== null && !brandingRead)) return <p className="loading" role="status">Loading</p>;
  // An invitation link works before sign-in: it shows the invitation and then asks the person to sign in.
  const invitation = /^#\/invitations\/([A-Za-z0-9_-]{20,})$/.exec(hash);
  const setupLink = /^#\/setup\/([A-Za-z0-9_-]{20,})$/.exec(hash);
  if (user === null) {
    if (path === ABOUT_HREF) return <AboutSignedOut />;
    if (setupLink) return <Setup token={setupLink[1]} branding={branding} onSignedIn={setUser} notice={sessionEnded ? SESSION_ENDED : undefined} />;
    if (invitation) return <Invitation token={invitation[1]} user={null} onSignedIn={setUser} notice={sessionEnded ? SESSION_ENDED : undefined} />;
    return <SignIn onSignedIn={setUser} branding={branding} notice={sessionEnded ? SESSION_ENDED : undefined} />;
  }

  const isAdmin = user.role === 'enterprise_administrator';
  const idleWarning = warningEndsAt !== null ? <IdleWarning endsAt={warningEndsAt} onStay={stay} busy={stayBusy} failed={stayFailed} /> : null;
  // Until the organisation is set up, an Administrator sees only onboarding and anyone else a short notice.
  if (branding && !branding.registered) {
    if (path === ABOUT_HREF) return <AboutSignedOut />;
    if (!isAdmin) return <><BeingSetUp onSignOut={signOut} />{idleWarning}</>;
    return (
      <>
        <header className="topbar onboarding-bar">
          <Letterhead branding={branding} place="header" />
          <span className="topbar-who">
            {user.displayName}
            <Button variant="quiet" onClick={signOut}>Sign out</Button>
          </span>
        </header>
        <OpsBanner hash={hash} isAdmin settingUp />
        <div id="main">
          <Onboarding
            onFinished={() => {
              loadBranding();
              go(GUIDE_HREF);
            }}
          />
        </div>
        {idleWarning}
      </>
    );
  }
  const note = parseNoteHash(hash);
  const run = parseRunHash(hash);
  const project = parseProjectHash(hash);
  const duplicating = parseDuplicateHash(hash);
  const setupGuide = parseSetupHash(hash);
  const deletedItem = /^#\/projects\/([0-9a-f-]{36})\/deleted\/([a-z]+)\/([0-9a-f-]{36})$/i.exec(hash);
  const quarantineCase = /^#\/quarantine\/cases\/([0-9a-f-]{36})(?:\/copies)?$/i.exec(hash);
  const contractContract = /^#\/contracts\/([0-9a-f-]{36})$/i.exec(path);
  const securityPage = /^#\/security\/(cases|grants)$/.test(hash);
  const summary = /^#\/summaries\/([0-9a-f-]{36})$/i.exec(hash);
  const thread = parseThreadHash(hash);
  const searching = isSearchHash(hash);
  const adminPage = /^#\/(people|ai|departments|domains|organisation|approvals|notifications-settings|deliveries|go-live|setup-guide|escalated-feedback|leadership-grants|access-settings|contract-admin|task-settings|storage|report-types|stage-templates|resources-admin|ai\/usage|admin\/analytics|admin\/analytics\/definitions|admin\/operations)$/.exec(path)?.[1];

  let page;
  if (invitation) page = <Invitation token={invitation[1]} user={user} onSignedIn={setUser} />;
  else if (isAdmin && adminPage === 'people') page = <People meId={user.id} />;
  else if (isAdmin && adminPage === 'ai') page = <AiAdmin key="ai" />;
  else if (isAdmin && adminPage === 'ai/usage') page = <AiAdmin key="ai-usage" initialTab="usage" />;
  else if (isAdmin && adminPage === 'departments') page = <Departments />;
  else if (isAdmin && adminPage === 'domains') page = <Domains />;
  else if (isAdmin && adminPage === 'organisation') page = <OrganisationScreen onBrandingChanged={loadBranding} meId={user.id} />;
  else if (isAdmin && adminPage === 'approvals') page = <ApprovalSettings />;
  else if (isAdmin && adminPage === 'notifications-settings') page = <NotificationsSettings />;
  else if (isAdmin && adminPage === 'deliveries') page = <Deliveries />;
  else if (isAdmin && adminPage === 'go-live') page = <GoLive />;
  else if (isAdmin && adminPage === 'setup-guide') page = <SetupGuide />;
  else if (isAdmin && adminPage === 'escalated-feedback') page = <EscalatedFeedback />;
  else if (isAdmin && adminPage === 'leadership-grants') page = <LeadershipGrants meId={user.id} />;
  else if (isAdmin && adminPage === 'access-settings') page = <AccessSettings />;
  else if (isAdmin && adminPage === 'contract-admin') page = <ContractAdmin />;
  else if (isAdmin && adminPage === 'task-settings') page = <TaskSettings />;
  else if (isAdmin && adminPage === 'storage') page = <StorageSettings />;
  else if (isAdmin && adminPage === 'report-types') page = <ReportTypes />;
  else if (isAdmin && adminPage === 'stage-templates') page = <StageTemplates />;
  else if (isAdmin && adminPage === 'resources-admin') page = <ResourceAdmin />;
  else if (hash === '#/resource-catalogue' && (maintainer || isAdmin)) page = <ResourceCatalogue />;
  else if (isAdmin && (adminPage === 'admin/analytics' || path === '#/analytics')) page = <Analytics hash={hash} />;
  else if (isAdmin && adminPage === 'admin/analytics/definitions') page = <Definitions />;
  else if (isAdmin && adminPage === 'admin/operations') page = <Operations />;
  else if (isAdmin && /^#\/settings\/sign-in(\?.*)?$/.test(hash)) page = <SignInSettings hash={hash} />;
  else if (isAdmin && hash === '#/settings') page = <SettingsHub reviewer={reviewer} />;
  else if (path === '#/leadership' && hasGrant) page = <Leadership hash={hash} prefs={prefs} ready={prefsLoaded} failed={prefsFailed} onChange={savePrefs} />;
  else if (path === '#/contracts' && contractsMe?.show) page = <main className="page"><Contracts hash={hash} me={contractsMe} meId={user.id} meName={user.displayName} /></main>;
  else if (path === '#/contracts/upload' && contractsMe && contractsMe.handles.length > 0) page = <main className="page"><ContractUpload /></main>;
  else if (contractContract && contractsMe?.enabled && user.outside !== true) page = <main className="page"><ContractPage key={contractContract[1]} contractId={contractContract[1]} meId={user.id} meName={user.displayName} me={contractsMe} /></main>;
  else if (quarantineCase) page = <CasePage key={quarantineCase[1]} caseId={quarantineCase[1]} />;
  else if (securityPage) page = <SecurityReviewPage meId={user.id} />;
  else if (hash === '#/notifications') page = <Notifications />;
  else if (hash === '#/my-ai-usage' && user.outside !== true) page = <MyAiUsage />;
  else if (hash === PROFILE_HREF || hash.startsWith(`${PROFILE_HREF}?`)) page = <MyProfile prefs={prefs} ready={prefsLoaded} failed={prefsFailed} onPrefs={savePrefs} orgColour={branding?.colour ?? null} outside={user.outside === true} />;
  else if (hash === TEST_RELEASE_HREF) page = <TestRelease />;
  else if (searching) page = <Search hash={hash} />;
  else if (summary) page = <SummaryPage key={summary[1]} summaryId={summary[1]} />;
  else if (thread) page = <Thread key={thread.threadId} projectId={thread.projectId} threadId={thread.threadId} meId={user.id} messageNo={thread.messageNo} answerId={answerIdFromHash(hash)} />;
  else if (deletedItem) page = <DeletedItemPage key={deletedItem[3]} projectId={deletedItem[1]} kind={deletedItem[2]} itemId={deletedItem[3]} />;
  else if (run) page = <RunInProject key={run.runId} runId={run.runId} itemId={run.itemId} meId={user.id} prefs={prefs} prefsReady={prefsLoaded} prefsFailed={prefsFailed} onPrefs={savePrefs} />;
  else if (note) page = <NoteDetail sourceId={note.sourceId} versionNo={note.versionNo} place={note.place} />;
  else if (duplicating) page = <DuplicateProject key={duplicating} projectId={duplicating} meId={user.id} />;
  else if (setupGuide) page = <ProjectSetup key={hash} projectId={setupGuide.projectId} step={setupGuide.step} meId={user.id} outside={user.outside === true} />;
  else if (project) page = <ProjectPage key={project.projectId} projectId={project.projectId} meId={user.id} tab={project.tab as ProjectView} itemId={project.itemId} prefs={prefs} prefsReady={prefsLoaded} prefsFailed={prefsFailed} onPrefs={savePrefs} />;
  else if (path === '#/projects' || parseHistoryHash(hash)) page = <Projects isAdmin={isAdmin} outside={user.outside === true} history={parseHistoryHash(hash)} hash={hash} />;
  else if (path === '#/my-tasks') page = <MyTasks hash={hash} meId={user.id} meName={user.displayName} prefs={prefs} ready={prefsLoaded} failed={prefsFailed} onPrefs={savePrefs} />;
  else if (path === '#/needs-you') page = <NeedsYou hash={hash} prefs={prefs} ready={prefsLoaded} failed={prefsFailed} onPrefs={savePrefs} />;
  else if (path === '#/reviews') page = <Reviews />;
  else if (path === ABOUT_HREF) page = <About />;
  else {
    // Any other address is a page this person cannot open, or one that does not exist (D166 item 17); Home says so,
    // except while the answer that would open Leadership or the resource catalogue is still on its way.
    const deciding = (path === '#/leadership' && !grantRead) || (onContractsPage && !contractsRead) || (hash === '#/resource-catalogue' && !maintainerRead);
    page = <Home hash={hash} userName={user.displayName} prefs={prefs} ready={prefsLoaded} failed={prefsFailed} onChange={savePrefs} refused={!isHomeAddress(path) && !deciding} />;
  }

  const secondCheck = noticeSeen === 'no' && prefsLoaded && mustShowSecondCheckNotice(user, prefs);
  const dismissNotice = () => {
    setNoticeSeen('seen');
    // The notice is gone: focus goes to the page's main heading, not back to the top of the page.
    setTimeout(() => {
      const target = document.querySelector<HTMLElement>('#main h1') ?? document.getElementById('main');
      target?.setAttribute('tabindex', '-1');
      target?.focus();
    }, 0);
    // Not saved: it stays closed for this visit and says so; the reason is not logged.
    void savePrefs({ ...prefs, notices: { ...prefs.notices, secondCheck: true } }).catch(() => setNoticeSeen('unsaved'));
  };
  return (
    <AppShell
      hash={hash}
      branding={branding}
      userName={user.displayName}
      access={{ isAdmin, setupGuide: goLiveOpen, hasGrant, hasContracts: contractsMe?.show === true, maintainer, reviewer, outside: user.outside === true }}
      onSignOut={signOut}
      onSignOutEverywhere={signOutEverywhere}
      navKeys={prefs.keys?.navigation !== false}
    >
      {secondCheck && <SecondCheckNotice onDismiss={dismissNotice} />}
      {isAdmin && showBackLink(hash) && (
        <nav aria-label="Setup guide" className="guide-back"><a href={GUIDE_HREF}>Back to the setup guide</a></nav>
      )}
      <StatusRegion>{noticeSeen === 'unsaved' && <p className="meta">{NOTICE_NOT_SAVED} <Button variant="quiet" onClick={() => setNoticeSeen('seen')}>Dismiss</Button></p>}</StatusRegion>
      <ViewSlot resetKey={path}>{page}</ViewSlot>
      {idleWarning}
    </AppShell>
  );
}
