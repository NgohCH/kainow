# Sub-project 11b: acceptance and the v0.1.0 test release

**Date:** 1 December 2026 · **Status:** design, for Product Owner approval
**Builds on:** D126 (cloud = a VM running Compose), D127 (v0.1 test release), the 10b release script and updater, the 11a interface, `tests/extraction`, `tests/a11y`, `tests/browsers`.
**Decisions proposed here:** D153 to D157 (first drafted as D152 to D156; renumbered on 1 Dec 2026 because D152 was taken by another change on `main`).

## 1. Why

Kainow is built (sub-projects 1 to 11a). The Product Owner wants people at **other organisations to install it themselves** and use it, as a test release (v0.1.0), and to send feedback before V1.0 launches. A tester's installation is not a throwaway: it can **go live in place and keep taking updates** through to V1.0. The Product Owner will run their own installation the same way, on a **Windows VM**.

So v0.1.0 has to survive a stranger installing it from the instructions alone, it has to keep their data across every later version, and it has to tell them plainly what it is and where to send feedback. 11b proves those things before anyone outside sees the release, and publishes it.

## 2. Goals, non-goals, anti-goals

**Goals**
1. A person at another organisation can install v0.1.0 on a Linux VM or a Windows VM from `INSTALL.md` alone, go live, and later update without losing data.
2. Every signed-in person can open an **About this test release** page: what v0.1 is, known issues, what to try, how to send feedback (GitHub Issues and an email address), and the source-code link.
3. The acceptance results the spec requires (section 16, O16) are measured and recorded honestly: Passed, Failed, Partly assessed, Not Assessed, or Blocked by an Unresolved Product Rule.
4. v0.1.0 is published, signed, from a new public repository `sawitclean` whose history contains no organisation name or domain.

**Non-goals**
- No new product feature beyond D153 to D157.
- No telemetry: an installation never reports anything back on its own.
- Windows with Docker Desktop on a personal desk is not a release check (it remains documented for trials).
- Managed container services and Cloudflare-hosted runtimes (Kainow is a Compose stack; D126).

**Anti-goals** (a failure even if everything "works")
- A result recorded as Passed when it was not measured with the people the spec requires (D127).
- A tester losing data on an update, or being told to reinstall.
- Tuning the extraction prompt to the assessment set and then reporting that set's scores as if unseen.
- Any organisation name or domain reaching `sawitclean`, in files, commit messages or author fields.

## 3. Decisions

- **D153 Go live in place.** An installation goes live on the database it already has: the go-live checklist closes on it and its data stays. `golive-init` (a new empty database) remains available for anyone who wants a clean start, but is no longer the only way to go live. Amends the 11 November 2026 go-live rule.
- **D154 Upgrade promise.** From v0.1.0 on, every later version upgrades a v0.1 database in place: migrations are forward-only, must work on real data, and no version may require a reset or reinstall. The updater carries an installation from v0.1.0 through v0.1.x to V1.0. The promise starts at the **final** v0.1.0: release-candidate installations are test installations and may need reinstalling if an rc's migration is reworked (the Product Owner's own Windows VM is installed from v0.1.0, or from an rc accepting that).
- **D155 Release candidates first, public but unannounced.** `sawitclean` is created at `NgohCH/sawitclean` and made **public at rc.1**, once the history rewrite and its scan are clean (installs and the updater fetch from GitHub without a password, so a private repository cannot be tested the way a tester uses it). Release candidates `v0.1.0-rc.N` are signed, marked as GitHub pre-releases, and not announced. When the exit criteria (section 6) hold, `v0.1.0` is tagged and announced, and the old repository is made private.
- **D156 Feedback and the About page.** Feedback goes to GitHub Issues on `sawitclean` (with templates) and to a feedback email address the Product Owner creates. Both are shown on the About this test release page. Nothing is sent automatically.
- **D157 Supported installation targets for v0.1.** A Linux VM (Ubuntu LTS) with Docker Engine, and a Windows VM with WSL 2 and **Docker Engine inside WSL** (the release check, and what the Product Owner uses). Docker Desktop stays documented as an alternative, with its licence condition (paid for organisations over 250 people or USD 10M revenue). Cloudflare Tunnel is a documented, optional way to give an installation an HTTPS address without opening ports, alongside the Caddy profile (review item M11).

## 4. Approaches considered

- **A. Finish everything, release once.** Simple, but the signed tag, a stranger's install and the first update are first exercised by real testers. Not chosen.
- **B. Release candidates on a private `sawitclean` (chosen by the Product Owner).** Every risky step (history rewrite, signing, clean install, update) runs before anyone outside sees it, and the rc.1 to rc.2 update is a real upgrade test. Costs one or two extra release rounds.
- **C. Release when automated checks pass.** Fastest, but the first tester becomes the install test. Not chosen.

## 5. The work

### 5.1 Go live in place (D153)
- Check what the go-live checklist, onboarding and `setup-invite` assume about the database today, and make the checklist close on an installation that was set up and used before going live (trial projects, users and data present).
- **Notices start at go-live (builder call, from the review).** `golive-init` sets `notification_settings.notices_from` to its run time so nothing from before go-live is emailed. Closing the checklist in place does the same: `notices_from` becomes the close time, so overdue reminders from trial work are not emailed to real people at go-live. No setup link is needed when going live in place (the Administrator already exists).
- Data from before go-live stays as it is. Trial projects are the organisation's to archive or delete with the existing tools; nothing is removed automatically.
- `INSTALL.md`: one path (install, set up, try, go live), with `golive-init` described as the optional clean start.

### 5.2 Upgrade promise (D154)
- Keep a **v0.1.0 reference database**: made by installing the final v0.1.0, running the load-test seed plus a walk-through's worth of data, dumping it, and storing the dump (or the script that recreates it) in the repository. Until v0.1.0 exists, the test runs against a stand-in made the same way from the current build; the v0.1.0 dump then replaces it permanently.
- A CI test applies the current migrations to that database and runs a short smoke check (sign in, open a project, read records, run the worker once). It fails if a migration cannot upgrade it.
- The updater (today `app/src/updater/version.ts` refuses any version with a suffix): accept `-rc.N`; release candidates are offered only to installations already on a release candidate of the same version; a final release is offered to everyone; an rc installation moves on to the final when it comes and from then on sees finals only. Installations on v0.1.0 are not offered later candidates.
- Write the promise into `CONTRIBUTING`/the release notes so later work keeps it.

### 5.3 About this test release (D156)
- A page reachable by every signed-in person (from the user menu and the help area), extending the About page the hardening session adds for the licence and source link (R20).
- Content: the version and that it is a test release; what v0.1 is for; **known issues**, rendered from `docs/release/v0.1-known-issues.md` at build time; what to try (a short list pointing at the user guide); how to send feedback (the Issues link and the email address) and what not to include (meeting content, keys, personal data); a plain statement of what it sends: "Kainow sends no usage data or feedback anywhere by itself. It checks GitHub for new releases, and sends email and AI requests only as you set it up."
- The Issues URL and the feedback email live in one constant; until the Product Owner supplies the address, the build shows only the Issues link and the release script refuses a final release without the address.

### 5.4 GitHub on `sawitclean`
- Issue templates: bug, installation problem, suggestion; each warns against pasting meeting content, keys or personal data and asks for the version shown on the About page.
- `SECURITY.md`: vulnerabilities go to the feedback email, not public issues.
- When it goes public (at rc.1): Issues on, with the labels the issue templates use (`bug`, `install`, `suggestion`); `main` protected (review item M9: required PR, required CI, no force-push or deletion) with "include administrators" off, so that `scripts/release.mjs` can still push the release commit and its tag to `main` as the Product Owner (`docs/operations/releasing.md` says why); the CI and scans from the hardening work running there.

### 5.5 Assessment set and real-model runs
- At least **12 synthetic notes**: English, Bahasa Melayu and mixed English–Malay; short meetings and 5,000–8,000 words; 5–40 reviewable items; ambiguity and non-commitments; no real organisation, person or meeting. Claude writes them and drafts the expected items; **the Product Owner and one reviewer agree the references** before scoring, and versions are kept.
- Runs use the product's own extraction code and prompt with the real OpenAI model the product ships as its default (`gpt-6.1-sol` on 1 Dec 2026; if the default changes, every input is rerun); the harness in `tests/extraction` must call the product path, not a copy of the prompt.
- Thresholds per input (O16): 95% of proposals supported, 90% of expected items captured; also exact source references, no invented owners or dates, no automatic authorisation. Report by item type and meeting size, with provider, model, settings, timings, failures and cost.
- If the prompt is changed after a run, all inputs are rerun, and the report says the set is no longer unseen.
- Generation time (aim about one minute) is measured here; reviewer time (aim about two minutes) is measured with the reviewer.

### 5.6 Newcomer test
- A written protocol and record sheet: installer journey (from `INSTALL.md` to go-live), member journey and management/review journey; errors, assistance given and time; the first useful loop (aim under five minutes, unaided).
- One newcomer before v0.1 (D127: the result stays **Partly assessed** until five newcomers have been observed). Observed with their consent, by screen sharing or in person; Claude can watch through a shared screen.

### 5.7 WCAG 2.2 AA audit
- Automated: the `tests/a11y` suite over every page, in every colour scheme, with representative data.
- Manual, done by Claude: keyboard-only use of every journey; zoom to 200% and 400% with reflow at 320 px; text spacing; responsive layouts; **screen reader: NVDA on the Product Owner's PC, driven by Claude with the Product Owner's permission**; charts have accessible equivalent values.
- Report per success criterion. Every failure is fixed, or recorded as a documented limitation that only the Product Owner can accept.

### 5.8 Load test in containers
- Repeat the 10b load test with the whole stack in containers, Docker capped to the recommended VM size, on the Product Owner's PC (Hyper-V/WSL limits). Publish the recommended size and the results in `INSTALL.md`.

### 5.9 Install and update checks
- From the signed rc tag, following only `INSTALL.md`: a clean **Ubuntu LTS VM** (Docker Engine) and a clean **Windows VM** (WSL 2 with Docker Engine inside it), both made with Hyper-V on the Product Owner's PC. The Product Owner's own Windows VM installation counts as a further check.
- Document the Windows VM requirement for nested virtualisation, the Docker Desktop licence condition, and Cloudflare Tunnel as an option.
- Update check: rc.1 to rc.2 through the updater on both VMs, data kept, go-live state kept.
- `scripts/release.mjs` makes a new "Release vX" commit, so v0.1.0 is not byte-identical to the last rc. Before v0.1.0 is announced: a clean install of v0.1.0 on the Linux VM, and the update from the last rc to v0.1.0 on the Windows VM (builder call, from the review).

### 5.10 The `sawitclean` repository and the release
- **History rewrite** on a fresh clone, never on the existing repository: remove the organisation's domain and its short form from every file, commit message and author or committer field; author and committer addresses on that domain become the `NgohCH` GitHub no-reply address. The domain and short form are typed by the Product Owner at the tool's hidden prompt at rewrite time, never in chat; they are never written into the repository, the rewrite script or its saved arguments. Verify with a scan of all blobs and messages that nothing remains. Only `main` and the release tags go to `sawitclean`; old PR branches do not. `NgohCH` is a person's account, not an organisation, and may stay.
- The default release repository in the code (`DEFAULT_RELEASE_REPO` in `app/src/config.ts`, today `NgohCH/kainow`) becomes `NgohCH/sawitclean`.
- The Product Owner creates the release signing key; its public part goes into `release/release-signers`.
- `scripts/release.mjs` targets `sawitclean` and supports `-rc.N` versions; `CHANGELOG.md` gets the v0.1.0 section.
- After the final release, development continues in `sawitclean`; the old repository stays private as an archive (its PR discussions remain there).

## 6. Order and exit criteria

1. Hardening (separate session) and outside members (separate session) merge into `main`.
2. 11b build: 5.1 to 5.4, the assessment set and harness, the protocols, the reference database test.
3. History rewrite and scan, `sawitclean` public (unannounced), **rc.1**.
4. On rc.1: assessment runs, accessibility audit, load test, install checks, newcomer test.
5. Fixes, **rc.2**, update check rc.1 to rc.2, recheck what changed.
6. **v0.1.0** when all of these hold:
   - CI green on `sawitclean` `main` (public from rc.1; before rc.1, CI runs on the old repository); the reference database upgrade test passes.
   - Assessment thresholds met on every input, or the affected capability is listed as failed in the known issues with the Product Owner's agreement.
   - No accessibility failure that is neither fixed nor accepted by the Product Owner.
   - Both clean installs and the update check pass.
   - The history scan is clean; the feedback email is set.
   - An acceptance results page (`docs/release/v0.1-acceptance.md`) lists every result with its status.

## 7. What the Product Owner provides

- OpenAI key (assessment runs and the AI probes), Anthropic key (AI configuration probe), a Microsoft 365 test tenant app (`probe-storage`, a real email).
- One reference reviewer and one newcomer.
- The feedback email address.
- The release signing key (Claude gives the commands).
- Creating `NgohCH/sawitclean` (empty); at rc.1 making it public, turning Issues on with the template labels and protecting `main` (administrators not included); at v0.1.0 making the old repository private.
- The organisation domain and short form for the history rewrite, typed by the Product Owner at the tool's hidden prompt at that time only, never in chat.
- Permission for Claude to drive NVDA and Hyper-V on their PC; a few free hours of the PC for the load test.

## 8. Left to the builder

The page layout of the About page within the 11a pattern; the exact reference-database contents; the history-rewrite tool (for example `git filter-repo`) and scan; the issue-template wording; the protocol forms; how the harness reaches the product extraction path.
