# Outside members, and sign-in with Microsoft or Google

Status: Approved by the Product Owner, 30 November 2026. Decisions D147 to D151; settings C123 to C125.

## 1. Why

The Product Owner, in their own words: "include members from other organizations - different email domains. Enable MFA, either Microsoft or Google. Internal organization members, can continue to use Entra ID."

Projects are delivered with people who are not on the organisation's staff: outsourced teams, providers, consultants, collaborators, co-authors and vendors delivering part of the project. Today Kainow cannot admit them. Every invitation is refused unless the address is on one of the organisation's approved email domains. As a result, the people doing much of the work cannot see their tasks, take part in the discussion or supply evidence.

The Product Owner also wants sign-in protected by a second check (multi-factor authentication, "MFA"). That check should come from the Microsoft or Google account people already have, not from something new that Kainow invents.

**What exists today (checked in the code, 30 November 2026).** There is **no Entra ID (Microsoft) sign-in** in Kainow. Everyone signs in by typing their email address and then a six-digit code that Kainow emails to them (`app/src/auth/auth.service.ts`). Kainow's only connections to Microsoft are the Microsoft 365 email sender (`app/src/email/m365-token.ts`) and the SharePoint/OneDrive storage connection (D102). Neither signs anyone in. So "internal members continue to use Entra ID" means, in practice, **adding** Microsoft sign-in for staff.

**Scope change.** The Intent Card (Outside V1.0), the Product Summary §15 and the Consolidated Specification §2 put "external-organisation participants" outside V1.0. The Consolidated Specification §2 says "Passwordless sign-in only, for eligible invited people. Domain matching alone grants no access". The invitation rules (§2) and the sign-in rules (§2) limit invitations to the same organisation. On 30 November 2026 the Product Owner brought outside members and Microsoft/Google sign-in into V1.0. This needs new decisions, D147 to D151, which supersede those statements as set out in §11. Everything else that was outside V1.0 stays outside. In particular, one installation still serves one organisation; outside members belong to projects, not to a second organisation.

## 2. Goals, non-goals, anti-goals

**Goals:**
- people from other organisations, on any email address, can be invited and become Members of a project;
- staff sign in with the organisation's own Microsoft account (Entra ID), so the organisation's Microsoft rules, including its phone check, apply to Kainow;
- outside members sign in with a Microsoft or Google account that uses the address they were invited on;
- everyone can see who is from outside the organisation, everywhere a person is named in a project;
- an Enterprise Administrator decides whether the organisation admits outside members at all.

**Non-goals:**
- a second organisation in one installation, or outside members with their own administrators;
- Kainow's own passwords, authenticator-app codes or passkeys;
- guest accounts in the organisation's Microsoft tenant or SharePoint sharing with outside members (§8.6);
- other sign-in providers (Apple, Okta, GitHub, SAML): a later decision;
- signing people out of Microsoft or Google when they sign out of Kainow.

**Anti-goals (a failure even if it works):**
- an outside member reaching anything outside the projects they belong to: another project, its name, the people list, Leadership, Analytics, the resource catalogue or any setting;
- someone getting into another person's Kainow account because a Microsoft or Google account somewhere claims the same email address;
- an Administrator locking everyone out by switching sign-in methods;
- an outside member holding a role that answers for the organisation (Project Manager, Deputy, Owner, Sponsor, Audit, Oversight, leadership, Administrator, security reviewer, storage Administrator).

## 3. Approaches

### 3.1 What an outside member may see (chosen by the Product Owner: A)

- **A. Like any Member (chosen).** They see what every Member of that project sees: the shared discussion, notes open to the whole project, tasks, decisions, risks and outputs. Anything confidential is marked Restricted, as it is today. Kainow reminds people at the moment they share: "This project includes outside members."
- B. Only what is marked "Shared with outside members". Rejected: it adds a tick to every screen and every access check, roughly doubles the build, and leaves outside members without context they need to do the work.

### 3.2 Who decides that outsiders may come in (chosen by the Product Owner: 1)

- **1. One organisation switch, and the project's leaders invite (chosen).** An Enterprise Administrator turns on "Allow outside members" (Off by default). While it is on, a Project Manager, Owner or Sponsor may invite any address as an outside Member.
- 2. A list of approved partner domains. Rejected: it does not suit freelancers on public mail services (allowing one means allowing them all), and every new vendor waits for the Administrator.
- 3. The Administrator approves each outside invitation. Rejected: too slow for day-to-day project work.

### 3.3 How people sign in (chosen by the Product Owner: 1)

- **1. Microsoft or Google for everyone; emailed codes only for setup and recovery (chosen).** Staff use the organisation's Microsoft account. Outside members use a Microsoft or Google account with their invited address. The six-digit emailed code remains only for the first Administrator's setup invitation and for emergency Administrator recovery.
- 2. The same, keeping emailed codes as everyday backup. Rejected: anyone who controls the mailbox could then get in without the phone check, which defeats MFA.
- 3. The same, plus Kainow's own authenticator-app code for outside members. Rejected for now: it means another app and step for outsiders and about a third more build. It remains a future option if the organisation needs MFA guaranteed for outsiders.

### 3.4 How it is built (the builder's choice, stated to the Product Owner)

- **The OpenID Connect library `openid-client` (chosen).** OpenID Connect is the standard method that Microsoft and Google both use to sign people in to other applications. `openid-client` 6.x is MIT-licensed and widely used. It brings two small dependencies (`jose`, `oauth4webapi`) and no native code, and it does the delicate checks: signature, issuer, audience, expiry, nonce and the PKCE code exchange. The version is pinned exactly, as every dependency in `app/package.json` is.
- Writing these checks by hand. Rejected: there would be no new dependency, but this is the code where a small slip becomes a security hole.
- A separate identity server (for example Keycloak) beside Kainow. Rejected: it is another service for each installation to run, back up and update, against the simple Compose installation (A09, D126).

## 4. People: from the organisation, or outside

### 4.1 The mark

Every account is either **from the organisation** or **outside** (`users.outside`, a boolean, false for every existing account).
- **When the account is made:** an account made for an invitation is outside when its address's domain is not one of the organisation's approved domains at that moment. Administrator-made accounts and the setup invitation always make accounts from the organisation, because they are only on approved domains, as today.
- **Fixed afterwards:** adding or removing an approved domain later changes no existing account. Adding one does not quietly turn outsiders into staff, and removing one does not quietly take roles away.
- **Changed only by an Enterprise Administrator:** on the Administrators and people page, with a reason, recorded with the previous and new value. Changing a person to outside is refused while they hold an Administrator role, a security reviewer or storage Administrator designation, or any project role or grant that outside members cannot hold (§4.2). The refusal names the roles; it names a project only to an Administrator who may see it. Changing a person to "from the organisation" requires their address to be on an approved domain.
- **What a change does:** changing a person's mark unlinks every provider account and ends their sessions and pending codes, as an email change does (§7). A person moved to the organisation must sign in again through the organisation's tenant. A person moved to outside loses any session opened as staff, and their next sign-in follows the outside rules (builder's call).
- **Email changes:** an Administrator-approved email change (D70) to an address on a different domain does not change the mark. The Administrator changes it separately if needed.

### 4.2 What an outside member may hold

An outside member may hold exactly one kind of project role: **Member**, in an ordinary project or a sub-project. Every other appointment is refused with "Outside members can only be Members.":
- Project Manager (including handover to them), Deputy, Owner, Sponsor;
- leadership of a parent project, and being marked as a sub-project's lead;
- Audit or Oversight grants, and leadership-summary grants (D89);
- Enterprise Administrator, security reviewer (D82), storage Administrator (D104).

Parent projects have no Members (D144), so an outside member never belongs to a parent project. As a Member of a sub-project, they read its parent's name, the common part of its shared items and the announcements, exactly like any sub-project Member (D144).

An outside member may not create projects or duplicate them (D140). They have no department: department is the organisation's central list (D134), so the department choice is not offered on their My profile and an Administrator cannot set one.

### 4.3 What an outside member sees and does inside a project

Inside a project where their membership is Active, an outside member is a Member like any other (§3.1, choice A):
- **Reading:** discussion, project-wide notes and minutes, tasks, decisions, questions, risks, outputs, resources, the Timeline and the Gantt chart. Restricted sources and meetings include them only when they are named in the audience.
- **Doing:** whatever a Member may do today, under the same rules: work on their tasks, post and reply, submit minutes for review, propose, ask AI questions within their own personal AI limit, add evidence, submit outputs, and export when the project's export roles include Member (D106).
- **Restricted material:** a Restricted audience's default (PM, Deputies, Owner, Sponsors) never contains an outside member, because they cannot hold those roles. Adding one by name shows "Outside member" beside their name in the audience picker.

### 4.4 What an outside member never sees: the walls

An outside member sees **only the projects they belong to**, through every path. Their side menu shows Work (Home, My tasks, Reviews, Projects) and their current projects. It never shows the Organisation group (Leadership, Analytics, My AI use, Resource catalogue) or the Administration group. The server refuses each organisation-wide route to them, whatever the screen shows. The full list of routes, with how each is closed, is in §9.2.

**Builder's call:** "My AI use" (their own usage) is hidden from outside members in V1.0. It is a personal page, but it sits in the Organisation group and shows organisation limits; their AI meter in the top bar still shows their own allowance.

### 4.5 Showing who is outside

Wherever a project names a person, an outside member's name carries **"Outside"** and the domain of their address, for example "Jane Tan · Outside · partnerco.example". The domain is shown, not the full address, unless the screen shows addresses today. This covers the People tab, the assignee on task rows, boxes and the task page, discussion authors, proposal and approval history, restricted-audience pickers, the Administrators and people page, and invitation lists. The label is text, never colour alone (WCAG 1.4.1). Screen readers hear "Jane Tan, outside member, partnerco.example".

### 4.6 Reminders at the moment of sharing

While a project has at least one outside member whose membership is Scheduled or Active, or an open invitation to one, these screens show a calm notice above the confirm button:

> **This project includes outside members.** People from other organisations will be able to read this. Choose Restricted if they should not.

The screens are: publishing notes or minutes, starting a meeting, starting a discussion thread, sharing an AI answer into a thread, approving a shareable summary for the whole project, setting an output Project-wide, and approving the publication of submitted minutes. The notice states a fact and asks for no extra click.

## 5. Inviting outside members

### 5.1 The organisation switch

**Allow outside members** (C123): Off by default. Only an Enterprise Administrator changes it, on a new "Outside members" box on the Access settings page, with a reason, recorded with the previous and new value.
- **While Off:** an invitation to an address outside the approved domains is refused, as today: "That address is not in an eligible organisation domain. Outside members are not allowed in this organisation."
- **Turning it Off:** before saving, the page shows how many outside members are Active or Scheduled and how many outside invitations are open. Saving stops new outside invitations. Open outside invitations can no longer be accepted ("This invitation is no longer valid"). **Existing outside members keep their memberships.** Their project's leaders remove them through the ordinary revoke action if they wish; nothing is removed automatically.
- **Restoring and extending:** taking an outside member's membership off hold (D29) or extending it (D28) does not depend on the switch. The switch governs new admissions only.

### 5.2 The invitation

While the switch is On, a Project Manager, Owner or Sponsor (the people who invite Members today) may invite **any** valid email address as a Member, including addresses on public mail services. The same holds when assigning a task triggers an invitation (D05).
- When the typed address is not on an approved domain, the form says, before sending: "**This person is outside your organisation.** They will join as an outside Member: they see this project like any Member and nothing else in Kainow." Only the Member role is offered.
- The invitation email to an outside address says which organisation invited them, names the project, and explains how to sign in: "Sign in with a Microsoft or Google account that uses this email address." It also links to the sign-in page.
- **Accepting** rechecks the switch, the account (not disabled) and that the role is still Member. It does not check the approved domains, because those apply only to the organisation's own people.
- Invitations to approved-domain addresses work exactly as today.

## 6. Signing in

### 6.1 Who uses which method

| Person | Signs in with | Kainow checks |
| --- | --- | --- |
| From the organisation | **Microsoft**, the organisation's own tenant only | the token comes from the organisation's tenant (`tid` equals the configured tenant ID), and the account is linked (§7) |
| Outside member | **Microsoft** (any work, school or personal account) **or Google** | the account is linked to this Kainow account (§7) |
| First Administrator, during setup | the emailed six-digit code from the setup invitation | as today (D68, D71) |
| Administrator recovery | the emailed code from `recover-admin` | as today (O07) |

A person from the organisation who chooses "Sign in with Google" is refused with "Use your organisation's Microsoft account." A Microsoft account from another tenant is refused for an organisation person with the same message. Every refusal of a sign-in is recorded in the audit trail without the address.

### 6.2 The sign-in page

The page shows, from the top: the organisation's logo and name (D71), then **Sign in with Microsoft**, then **Sign in with Google** (only when the Google connection is set up), then "Sign in with an emailed code". The emailed-code choice appears only while everyday emailed codes are On (§6.4), or as the setup or recovery path. The buttons use the providers' own wording and marks, as their branding rules require. These are the providers' marks, not an organisation's name or branding, so the "no organisation names" rule is not affected. They must still meet contrast and focus rules (WCAG 2.2 AA).

A sign-in that fails tells the person what to do, without saying whether an account exists: "Kainow could not sign you in with that account. Use the Microsoft or Google account for the address you were invited on, or ask the person who invited you."

### 6.3 How a sign-in works

The flow is OpenID Connect authorisation code with PKCE:
1. The person chooses a provider. Kainow stores a short-lived sign-in request (state, nonce, PKCE verifier, provider, the page to return to, created time; 10 minutes, single use) and sends the browser to the provider.
2. The person signs in at Microsoft or Google, including any phone check their account requires.
3. The provider returns to `/api/auth/oidc/<provider>/callback`. Kainow exchanges the code, has `openid-client` verify the ID token (signature, issuer, audience, expiry, nonce), and finds the Kainow account linked to that provider account (§7).
4. If the account is Active or Invited, not disabled and not locked, Kainow starts a session exactly as the emailed-code path does today: the same cookie, the same 30-minute idle and 12-hour maximum (D67), the same anti-forgery token, and the same "first sign-in makes an Invited account Active".

Kainow asks only for `openid email profile`. It never asks for mail, files or directory access through sign-in, and it stores no provider access or refresh tokens.

### 6.4 Everyday emailed codes

**Everyday sign-in with emailed codes** (C124): **On** by default, so an installation keeps working after this update until Microsoft sign-in is set up. An Enterprise Administrator turns it Off on the Sign-in settings page, with a reason.
- **Turning it Off** is refused unless Microsoft sign-in is set up and the Administrator making the change signed in to this session with Microsoft. That proves the path works, so nobody is locked out.
- **While Off,** `request-code` sends a code only to a person who holds an open setup invitation or recovery link. Everyone else gets the same "ok" answer and no code, so the endpoint still reveals nothing.
- **Outside members never use emailed codes**, whether everyday codes are On or Off (builder's call). The Product Owner chose sign-in through a provider so that the provider's phone check applies, and an emailed code would skip it. `request-code` treats an outside account, or an open outside invitation, as unknown, so it gets the same "ok" and no code. The one exception is the one-time address proof at first link (§7), which is a separate step after a provider sign-in, never a sign-in on its own.
- So that outside invitees can always sign in, **turning "Allow outside members" On is refused** until at least one provider that accepts outside members is set up: Google, or Microsoft with "accepts other organisations" (§6.6). The refusal says: "Set up Google sign-in, or Microsoft sign-in for other organisations, first." Removing the last such connection is refused while the switch is On.
- A new go-live checklist step, "Set up Microsoft sign-in and turn off everyday emailed codes", is ticked by Kainow itself once both are true. It is inserted after the organisation step; the steps after it move down one place, and the checklist then has 14 steps.

### 6.5 The phone check (MFA)

- **Staff:** the organisation's Microsoft administrator makes the phone check compulsory for Kainow in Microsoft Entra (Conditional Access, or security defaults). Kainow shows how in the sign-in settings and in INSTALL.md. Microsoft then enforces it on every staff sign-in, before Kainow sees anything.
- **Outside members:** the phone check belongs to their own account. Kainow asks Google for the authentication methods used (the `amr` claim, which Google's "security bundle" returns on request through the `claims` parameter when it knows them), and reads `amr` from Microsoft's token where it is present. Providers report this unevenly: Microsoft's v2.0 ID tokens may not carry `amr` at all. Many rows may therefore read "not reported", and the words say plainly that this means "not told", not "not done". The builder verifies, with a real Google account and a real Entra tenant during the by-hand check (§10), what each provider actually returns, and records it in the acceptance record. If Google returns nothing even on request, the display stays, and the finding is reported to the Product Owner.
- **Recorded, not enforced:** each sign-in records whether the provider reported a second check (`amr` containing `mfa`, or a method that implies one). The project's People tab and the Administrators and people page show, for each person who signs in with Microsoft or Google, "Phone check: confirmed at last sign-in" or "Phone check: not reported". "Not reported" means the provider did not say; it does not mean the person has no phone check. Kainow does not refuse a sign-in for "not reported", because providers do not always report it and refusing would lock out people who do use one.
- **Outside members are told once,** on their first sign-in: "Please make sure your Microsoft or Google account has 2-step verification turned on. It protects this project's information."

### 6.6 Connecting Kainow to Microsoft and Google

A new **Sign-in** page in the Settings hub (Security group), for Enterprise Administrators only. It has two boxes:
- **Microsoft:** the organisation's tenant ID, the application (client) ID, a client secret, and **"Accepts other organisations"** (Off by default). It shows the exact redirect address to paste into the app registration (`<appUrl>/api/auth/oidc/microsoft/callback`).
  - **Off:** the registration may be single-tenant, as many organisations' policies require. Kainow uses the tenant's own endpoint (`login.microsoftonline.com/<tenant>/v2.0`), so the Microsoft button serves staff only. Outside members use Google.
  - **On:** the page says the registration must accept "accounts in any organisational directory and personal Microsoft accounts". Kainow then uses the `common` endpoint and checks the issuer against the token's `tid`. The one Microsoft button serves staff and outside members alike.
  - This is the organisation's Microsoft administrator's choice, so it is a setting rather than a rule (builder's call).
- **Google:** a client ID and client secret from a Google Cloud OAuth client, with the redirect address `<appUrl>/api/auth/oidc/google/callback`.

The secrets are entered through a protected form, encrypted with the protected key (as D102), never shown again, and replaceable. Each box has **Test** (builder's call):
- **Microsoft's Test** is a real sign-in: the Administrator is sent to Microsoft, and on success their account is linked (if not already) and their session is renewed as a Microsoft sign-in. That session then meets §6.4's rule for turning everyday codes Off.
- **Google's Test** checks the connection only. Kainow sends the Administrator to Google with a request marked as a test, exchanges the code and verifies the token, then reports "Google sign-in works" with the Google account's address. It links nothing and starts no session, because staff do not sign in with Google.
- Sign-in requests therefore carry a purpose (`sign_in`, `link`, `test`), and each session records how it was signed in (`email_code`, `microsoft`, `google`). A saved connection reads "Set up", "Not set up" or "Failing: <reason>" in the Settings hub summary. Removing the Microsoft connection is refused while everyday emailed codes are Off. Every change is recorded with a reason and without the secret.

The Microsoft sign-in registration may be the same app registration as the email sender or storage connection, or a separate one. INSTALL.md recommends a separate one, so that its permissions stay narrow.

## 7. Matching a sign-in to a person

A person is recognised by **the email address they were invited on**. At their first sign-in through a provider, their Kainow account is **linked** to that one provider account. Afterwards only a linked account signs in to it.

- **Links** (`user_identities`): provider (`microsoft` or `google`), issuer, subject (`oid` with `tid` for Microsoft, `sub` for Google), the address at linking, linked at, last used at, unlinked at, unlinked by and the reason. A provider account links to at most one live Kainow account. A Kainow account has at most one live link per provider.
- **First sign-in through a provider:** the address Kainow reads from the token (Microsoft: `email`, or `preferred_username` for the organisation's own tenant; Google: `email`) must equal the Kainow account's address, or the address of an open invitation, compared without case.
- **Address proof at first link** (builder's call, protecting against a provider account that merely claims someone else's address):
  - Organisation people through the organisation's own tenant: the tenant is the authority, so linking needs no more.
  - Google accounts with `email_verified` true: no more.
  - Any other first link, such as a Microsoft account from another tenant or a personal Microsoft account: Kainow sends a six-digit code to the invited address (D66 rules: ten minutes, five tries) and links only once it is typed. This happens once per link, never again.
  - This keeps a Microsoft tenant that someone else controls from claiming a vendor's address.
- **Unlinking:** an Enterprise Administrator may unlink a person's provider account, for example after they lose access to it, with a reason. Their next sign-in links again under the same rules. Unlinking ends that person's sessions.
- **Email change (D70):** approving an email change unlinks every provider link, ends sessions and pending codes (as today), and the person links again with the new address.
- **Disabled accounts** cannot sign in by any method. Their links stay, so re-enabling does not need re-linking.

## 8. Effects elsewhere

### 8.1 Emails, digests and notifications
Outside members receive the same project emails, digests and notifications as any Member, filtered at delivery as today (D25). An Administrator-scoped notice never goes to an outside member, because they never hold an Administrator role.

### 8.2 AI
An outside member's AI questions draw on what they may read and are charged against their personal allowance (D76, D85), as for any Member. No change.

### 8.3 Search
Search covers only projects the person belongs to (today's rule). No change; covered by the wall tests (§10).

### 8.4 Dashboards
Home, Needs you and My tasks cover only their projects. Leadership dashboards and Analytics count outside members' tasks as project tasks. The organisation's people figures in Analytics show outside members as a separate count, never mixed into staff counts.

### 8.5 Holds, disabling and readmission
Unchanged rules (D28 to D30). Disabling an outside member's account works as for anyone. Readmission after revocation needs a fresh invitation, which needs the switch On.

### 8.6 SharePoint
Kainow does not share SharePoint or OneDrive folders with outside members in V1.0. They are not accounts in the organisation's tenant, and adding guests to the tenant is outside this change. Their row shows "Not shared in SharePoint", as D103 already does for anyone Kainow cannot share with. They read filed outputs in Kainow, through the output's Kainow view and its download, where the output's audience allows. **For the Product Owner to check:** if outside members must open filed files in SharePoint itself, that is a later decision about guest access.

### 8.7 Exports and history
Exports and history name outside members with the "Outside" mark where they name people. The mark at the time of an action is not stored per action: history shows the person's current mark.

## 9. Server and records

### 9.1 Records (migration 0051, or the next free number when built)
- `users.outside boolean NOT NULL DEFAULT false`.
- `user_identities`: links (§7), with unique live (provider, issuer, subject) and unique live (user, provider).
- `oidc_requests`: short-lived sign-in requests (§6.3), removed when used or after 10 minutes.
- `sign_in_settings`: one row with the Microsoft tenant ID and client ID, the sealed Microsoft secret, the Google client ID, the sealed Google secret, `email_codes_everyday` (default true), `outside_members_allowed` (default false), and updated by and at.
- `sign_ins`: one row per successful sign-in: user, method (`email_code`, `microsoft`, `google`), whether a second check was reported, and when. This drives "Phone check" (§6.5) and "last signed in".
- `link_codes`: the one-time address proof at first link (§7), with the same shape and rules as `login_codes`.

### 9.2 The walls, route by route
§4.4 is enforced on the server. The authoritative list of routes, with how each is closed, is in Appendix A. Two mechanisms do the work:
- a new role check, `notOutside`, in the access decorators, which refuses an outside member with 403 on every organisation-wide route;
- the existing project-membership checks on project routes, unchanged.

### 9.3 Configuration
- `appUrl` (already configured) is the base for the redirect addresses.
- Nothing new in `.env`: the connection secrets live in the database, sealed with the protected key.

## 10. Verification

- **Unit:** domain-to-mark rules; link matching (equal address, case, open invitation, already linked elsewhere); address-proof rules per provider; `amr` reading; the emailed-codes switch rules.
- **Server (HTTP):** sign-in with a fake OpenID provider in the tests: success, wrong tenant for staff, Google refused for staff, unlinked account, link with address proof, disabled, locked, replayed state, expired request and wrong nonce. Inviting outsiders with the switch Off and On; refusal of every non-Member role (one test per entry point in §4.2); acceptance after the switch is turned Off.
- **The wall suite:** for an outside member who is a Member of one project, every route in Appendix A is refused or returns only their project's data. Every project-list, search, Home, Needs you, My tasks, notification and digest path names only their project.
- **Web:** the sign-in page; the invite form's outside notice; the "Outside" label; the sharing notice; the Sign-in and Access settings pages; the menu for an outside member.
- **Accessibility:** the existing audit, extended with the sign-in page, the Sign-in settings page, an outside member's view and the notices, at 1200 and 375 px in Light and Dark.
- **Browser smoke:** sign in through the fake provider, invite an outside member, accept as them, see only their project.
- **Real providers, by hand before go-live:** a real Entra tenant sign-in with Conditional Access MFA, a personal Microsoft account, and a Google account. This is recorded in the acceptance record as Not assessed until done.

## 11. Decisions and supersession

- **D147 Outside members.** People from other organisations may be invited as outside Members of a project (§4). They may hold only the Member role, see their projects like any Member and nothing else, and are labelled "Outside" with their domain everywhere they are named. This supersedes "external-organisation participants" in the Intent Card's Outside V1.0 list, "Participants outside same-organisation eligibility" in the Product Summary §15, "outside-organisation participants" in the Consolidated Specification §2, and the same-organisation limits in the invitation rules §2 and the sign-in rules §2 for outside members only.
- **D148 The organisation switch.** "Allow outside members" is Off by default and changed by an Enterprise Administrator with a reason. While it is On, a Project Manager, Owner or Sponsor may invite any address as an outside Member (§5).
- **D149 Sign-in with Microsoft or Google.** Staff sign in with the organisation's Microsoft tenant; outside members with Microsoft or Google. Everyday emailed codes are On until an Administrator who signed in with Microsoft turns them Off. Emailed codes always remain for setup and recovery (§6). This refines "Passwordless sign-in only" (§2) and D66: sign-in stays passwordless.
- **D150 Matching and linking.** A person is matched by their invited address and linked to one provider account at first sign-in, with a one-time emailed proof where the provider does not prove the address. Administrators may unlink; email changes unlink (§7).
- **D151 The phone check.** For staff it is enforced by the organisation's Microsoft tenant. For everyone it is recorded and shown as reported by the provider, and never used to refuse a sign-in (§6.5).

Settings: **C123** Allow outside members; **C124** Everyday sign-in with emailed codes; **C125** Sign-in connections (Microsoft, Google).

Documents to update when built: the Intent Card (principle 4 and Outside V1.0), the Product Summary §3, §5, §6 and §15, the Consolidated Specification §2, §4, §13 and the register, the Sign-in rules §2 and §10, the Invitation rules §2 and §4, the Permission Matrix, the Configuration Catalogue, INSTALL.md (registering Kainow with Microsoft and Google) and the go-live checklist.

## 12. Builder's calls (Claude's, for the Product Owner to check)

1. The mark "outside" is fixed when the account is made; changing approved domains later changes no one. Only an Administrator changes it, with a reason (§4.1).
2. Outside members cannot hold any role besides Member, cannot create or duplicate projects, and have no department (§4.2).
3. "My AI use" is hidden from outside members (§4.4).
4. Turning the switch Off keeps existing outside members, but stops open outside invitations from being accepted (§5.1).
5. Everyday emailed codes stay On after the update until an Administrator who signed in with Microsoft turns them Off; a go-live step reminds them (§6.4).
6. The phone check is recorded and shown, never enforced by Kainow (§6.5).
7. The first link of a Microsoft account from another tenant, or of a personal Microsoft account, needs a one-time emailed code to the invited address (§7).
8. An email change unlinks provider accounts (§7).
9. No SharePoint sharing with outside members in V1.0 (§8.6).
10. History shows a person's current "Outside" mark, not the mark at the time of each action (§8.7).
11. Outside members never sign in with an emailed code, even while everyday codes are On. Turning "Allow outside members" On therefore needs Google, or Microsoft for other organisations, to be set up first (§6.4).
12. Microsoft sign-in has "Accepts other organisations" (Off by default), so a single-tenant registration works for staff, and outside members then use Google (§6.6).
13. Microsoft's Test is a real sign-in that also unlocks turning everyday codes Off; Google's Test only checks the connection (§6.6).
14. Changing a person's mark unlinks their provider accounts and ends their sessions (§4.1).

## Appendix A. Organisation-wide routes and how each is closed

From the code survey of 30 November 2026. Paths are under `app/`. "Refuse" means: the server answers 403 to an outside member, and the web app does not offer the screen.

**A.1 Already closed: needs an Administrator action, a grant or a designation that an outside member can never hold (§4.2).** No change is needed beyond the §4.2 refusals. This group covers:
- the people directory (`GET/POST /users`; every people picker for Administrator screens);
- departments and domains admin, stage-template changes, leadership grants admin and Analytics;
- the organisation profile, Access settings, the Settings summary, organisation approval policy, organisation notification settings, analysis settings and report-type admin;
- email deliveries, escalated feedback, Operations, Updates, Storage and resource settings;
- AI models, organisation AI usage and spend settings, and the go-live checklist;
- the Security routes (Administrator or reviewer), the leadership summary (needs a grant), organisation spend (`GET /ai/spend` without a project), owning-department changes, and the `?all=1` lists;
- resource catalogue changes (maintainer).

**A.2 Open today to every signed-in person and organisation-wide: refuse to outside members.**

| Route | Today | For an outside member |
| --- | --- | --- |
| `GET /departments` (`projects/organisation.controller.ts:289`) | every active department | Refuse. Their screens do not use it: new project, duplicate and own department are closed to them, and the project department panel, output registration and Analytics are for roles they cannot hold. |
| `PUT /me/department` (`users/profile.controller.ts:30`) | sets one's own department | Refuse (§4.2: no department). |
| `GET /stage-templates` (`projects/stage-templates.controller.ts:364`) | every active template, for the new-project form | Refuse. |
| `GET /resources/catalogue` (`resources/catalogue.controller.ts:37`) | every active catalogue entry, for the resource line form | Refuse: only a PM, Deputy, Owner or Sponsor maintains lines (D91). Resource line rows inside a project keep showing their item's name, as today. |
| `POST /projects` and `POST /projects/:id/duplicate` (`projects/projects.service.ts:238-252`, `duplicate.service.ts:231`) | any person on an eligible domain may create | Refuse, with an explicit "outside members cannot create projects" check. `assertMayCreate` already fails for them because their domain is not eligible, but the rule must not rest on the domain list (§4.1). |
| Creating a sub-project (`sub-projects.service.ts:55`) | the parent's PM | Already impossible (they are never a PM); covered by the same explicit check. |
| `GET /ai/usage/mine` (`ai/usage.controller.ts:19`) | one's own spend this month by project name | Refuse, and hide "My AI use" (builder's call 3). |
| `GET /report-types` (`outputs/settings.controller.ts:24`) | active report types | Allowed only if a Member's output submission form needs it; otherwise refuse. The builder checks the form and records which. |

**A.3 Harmless, left open:** `GET /me/profile` and `GET`/`PUT /me/preferences` (their own); notifications, unread count, away periods and email preferences (their own projects); `GET /auth/me`; the operations and updates banners (protective mode and a scheduled update concern everyone); `GET /leadership/me`, `GET /security/me` and `GET /resources/catalogue/me` (each answers "no" for them); the public branding, logo, public state, setup, invitation-by-token and health routes.

**A.4 Project-scoped:** every other route resolves its project and goes through `ProjectAccess` (`projects/access.service.ts:171-268`). `visibleProjectIds` gives an outside member only their memberships active today, plus the parent of a sub-project they belong to (name only, D144); they never hold the Audit or Oversight grants that would add more. `GET /projects`, `GET /search` and `GET /dashboard/me` all use `visibleProjectIds`. No change, but all of them are in the wall suite (§10).

**A.5 Entry points that appoint or grant (each gets the §4.2 refusal for an outside target):**
1. invite by email: `invitations.service.ts:155` (`invite`), when the role is not Member;
2. resend: `:233`, the same rule;
3. handover to a new PM: `:313`;
4. appointing an existing person by id: `memberships.service.ts:185` (`appoint`), through `insertAppointment` (`:140`), which also covers every later path;
5. extending, changing dates or restoring a hold for an outside member's Member role: allowed. In `holds.service.ts:118` the domain recheck is replaced by: from the organisation, on an eligible domain; or outside (§5.1);
6. creator becomes PM: closed by A.2;
7. sub-project leadership copied from the parent (`shared-leadership.ts:147`): the parent's leaders can never be outside, and the `insertAppointment` check guards it anyway;
8. marking a sub-project lead: `sub-projects.service.ts:110` (the lead must be a local Deputy, which an outside member cannot be);
9. task assignment that invites: `records.service.ts:247` and `invitations.service.ts:199` (`issueMemberInvitation`), allowed for an outside address while the switch is On (§5.2);
10. Audit and Oversight grants: `grants.service.ts:78` (`request`), refusing an outside target;
11. leadership grants: `leadership/grants.service.ts:92`;
12. security reviewer: `security.service.ts:212`;
13. storage Administrator: `storage/admins.service.ts:103`;
14. resource catalogue maintainer: `resources/settings.service.ts:137` (added to §4.2's list);
15. Enterprise Administrator: `users.service.ts:38` (Administrator-made accounts are on approved domains), and the setup and recovery links (approved domains only, `recover-admin.ts:103`);
16. accepting an invitation (`invitations.service.ts:280`): the domain recheck at `:290` becomes: an approved-domain address, or an outside address while the switch is On and the role is Member.

**A.6 SharePoint:** `storage/connectors/graph.ts:497-507` already refuses anyone who is not on an approved domain (directory lookup off) or not a tenant account other than a guest (lookup on). Outside members therefore show "Not shared in SharePoint" with no change (§8.6).

**A.7 Names in the web app:** there is no shared person-name component. Names are rendered inline in about 40 views. The build adds one `PersonName` component, which renders the name and, for an outside member, "· Outside · <domain>". Every project-scoped view that names a person uses it. The API adds `outside` (and the domain where only a name is sent today) to the person fields those views receive.
