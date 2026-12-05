# Kainow V1.0 — Sign-in, Access Requests and Account Lifecycle Rules

**Version:** 1.0  
**Date:** 6 November 2026  
**Status:** Accepted product rules and configurable settings  
**Scope:** Passwordless sign-in, account eligibility and disabling, project membership holds, restoration/readmission, and additional Audit/Oversight permissions. Development methods and environment setup are excluded.

## 1. Purpose and relationship to earlier documents

Kainow separates organisation-wide account eligibility from access to individual projects. An enabled account does not by itself grant project membership, and a project Manager cannot override an Administrator-disabled account.

This document supplements the V1.0 Product Summary and the accepted role-management, invitation/membership, project-lifecycle, configurable business-rule, discussion-access and core-record documents.

It resolves three earlier open matters:

- Audit/Oversight permissions coexist with a main project role as additional scoped grants.
- A membership On Hold can be restored after investigation without a fresh invitation, subject to current eligibility and permissions.
- A Revoked membership requires fresh invitation and acceptance; the former membership is not simply reactivated.

## 2. Passwordless sign-in and eligibility

- Passwordless sign-in only, using an approved method that verifies control of the invited email address.
- Do not create or store a Kainow account password.
- Eligibility requires the approved organisational domain rules and explicit invitation. Domain matching alone does not create access.
- Invitations to the organisation's own people remain limited to the approved domains. **External partners (D147, D148):** while "Allow external partners" (C123) is On, a Project Manager, Owner or Sponsor may invite any address as an external partner. External partners may hold only the Member role. The account's outside mark, set when the account is made, decides which rules apply, not the domain list (§2.4).
- The Enterprise Administrator determines organisational eligibility and permitted exceptions within that boundary.
- Sign-in links/codes are single-use and have configurable validity.
- Account recovery must not introduce a password or silently bypass eligibility.

Disabling passwordless sign-in for an individual suspends their ability to access Kainow; it does not enable an alternative password-based route.

### 2.1 Who signs in how (D149)

| Person | Signs in with | Kainow checks |
| --- | --- | --- |
| From the organisation | Microsoft, the organisation's own tenant only | the sign-in comes from the organisation's tenant, and the account is linked (§2.2) |
| External partner | Microsoft (any work, school or personal account) or Google | the account is linked to this Kainow account (§2.2) |
| First Administrator, during setup | the emailed six-digit code from the setup invitation | as before (D68, D71) |
| Administrator recovery | the emailed code from the recovery link | as before (O07) |

- A person from the organisation who uses Google, or a Microsoft account from another tenant, is refused: "Use your organisation's Microsoft account."
- A failed sign-in never says whether an account exists. Every refusal is recorded in the audit trail without the address.
- A provider sign-in starts the same session as the emailed-code path: the same idle and maximum limits (D67), and the first sign-in makes an Invited account Active.
- Kainow asks Microsoft and Google only for the person's identity (name and email address). It stores no provider access or refresh tokens.
- A sign-in is bound to the browser that started it. Finishing it in another browser fails. Starting a sign-in in two tabs at once makes the first tab's sign-in expire: use one tab.
- Provider sign-in does not accept setup or recovery links; those stay on emailed codes.
- **Everyday emailed codes (C124)** are On by default, so an installation keeps working until Microsoft sign-in is set up. An Enterprise Administrator turns them Off on the Sign-in settings page, with a reason. Turning them Off is refused unless Microsoft sign-in is set up and the Administrator signed in to this session with Microsoft. While Off, a code is sent only to a person with an open setup invitation or recovery link; everyone else gets the same answer and no code. A code sent just before the switch stays usable until it expires (at most ten minutes).
- **External partners never sign in with an emailed code**, whether everyday codes are On or Off. For this reason "Allow external partners" can be turned On only once Google, or Microsoft accepting other organisations, is set up.

### 2.2 Matching and linking (D150)

- A person is recognised by the email address they were invited on. At their first sign-in through a provider, their account is linked to that one provider account; afterwards only that linked account signs in to it.
- The address in the provider's token must equal the account's address or an open invitation's address, ignoring case.
- **Address proof at first link:** none for the organisation's own tenant, or for a Google account whose address Google has verified. Any other first link (a Microsoft account from another tenant, or a personal Microsoft account) needs a six-digit code sent to the invited address (ten minutes, five tries). This happens once per link.
- **Limits on link codes:** a person has at most one live link code; at most six are sent in an hour; after two codes are used up without success, no new one is sent for 30 minutes. Side effect: someone who controls another organisation's Microsoft account and claims a person's address can delay that person's first link by about 30 minutes. Sign-ins already linked are unaffected.
- **Unlinking:** an Enterprise Administrator may unlink a person's provider account, with a reason. It ends that person's sessions; their next sign-in links again under the same rules.
- Disabled accounts cannot sign in by any method. Their links stay, so re-enabling does not need re-linking.

### 2.3 The phone check (D151)

- For staff, the organisation's Microsoft administrator makes the phone check (multi-factor authentication) compulsory for Kainow in Microsoft Entra. Microsoft enforces it before Kainow sees the sign-in.
- For everyone, each sign-in records whether the provider reported a second check. People see "Phone check: confirmed at last sign-in" or "Phone check: not reported". "Not reported" means the provider did not say, not that there is no phone check.
- Kainow never refuses a sign-in because the phone check was not reported.
- The phone check is shown on a project's People tab only to its Project Manager, Deputies, Owner and Sponsors, and to Enterprise Administrators (also on the Administrators and people page).
- External partners are asked once, at first sign-in, to turn on 2-step verification in their Microsoft or Google account.

### 2.4 The outside mark

- Every account is either from the organisation or outside. An account made for an invitation is outside when its address's domain is not approved at that moment.
- The mark is fixed afterwards: an existing account's mark decides, not the domain. Adding or removing an approved domain changes no existing account.
- Only an Enterprise Administrator changes it, with a reason. Changing a person to outside is refused while they hold an Administrator role, a security reviewer or storage Administrator designation, or any project role or grant external partners cannot hold, including one that has expired but was not revoked. Changing a person to "from the organisation" needs an address on an approved domain.
- Changing the mark unlinks every provider account and ends the person's sessions and pending codes.

## 3. Separate account, membership and grant states

### Account states

| State | Meaning |
| --- | --- |
| Invited | The person has been invited but has not completed account admission. |
| Active | The organisation account is enabled and eligible to sign in, subject to verification and current policy. |
| Disabled | Organisation-wide sign-in and access are disabled. |

Account Active does not imply Active membership in any project.

### Project membership states

The invitation/membership document defines Scheduled, Active, Expired and Revoked membership. Add **On Hold**:

| State | Meaning |
| --- | --- |
| On Hold | Membership access is temporarily suspended pending investigation and an authorised restoration or revocation decision. Roles, assignments and history are preserved. |

Invitation status remains separate. On Hold is not the same as Declined, Expired or Revoked, and project Deferred status is not a membership hold.

### Additional access grants

Audit and Oversight are additional project-scoped permission grants, separate from the main project role. They do not require replacing that main role and do not permit otherwise prohibited management-role combinations.

## 4. Disabling an account and placing membership On Hold

When the Enterprise Administrator disables an individual's sign-in:

1. Block organisation-wide account access.
2. Invalidate active sessions and pending sign-in links/codes.
3. Place current project memberships On Hold and preserve their roles, assignments and history.
4. Alert each affected Project Manager for investigation.

Existing Expired or Revoked memberships must not be revived by this process. No project or additional grant can bypass the disabled account's access restriction.

### While On Hold

- No project access is granted through that membership.
- Tasks remain assigned and visibly flagged for Manager attention.
- Do not automatically reassign, complete or cancel tasks.
- Membership and time-limited grant expiry continue.
- Preserve historical contributions, approvals and activity.
- Clearing a hold cannot revive an expired or revoked appointment.

## 5. Investigation and restoration from On Hold

- The Project Manager investigates and records the finding and recommended restoration or revocation.
- Actions must remain within the accepted role-management permissions.
- Where the Manager lacks authority over the affected role, submit the finding to an authorised role manager.
- A Manager cannot independently restore organisation-wide sign-in when the Administrator has disabled it.

### On Hold → Active

An authorised role manager may restore membership to Active when:

- The account is enabled and organisational eligibility is valid.
- Membership dates remain valid and its start date has been reached.
- Current RBAC and role-separation requirements are satisfied.
- The investigation outcome and restoration reason are recorded.

**No new invitation is required for this On Hold restoration.**

If the appointment has expired, the authorised extension rules apply first. A future-dated appointment must not become Active before its start date; its Scheduled treatment must respect the membership rules.

Re-enabling the organisation account alone does not clear project holds. Each affected project requires its own authorised disposition.

## 6. Revocation and fresh readmission

If membership is Revoked, readmission follows the new-admission process:

1. An authorised person issues a fresh project invitation.
2. The recipient explicitly accepts it.
3. Current organisational eligibility, membership dates, RBAC and role-separation rules are checked.
4. The newly authorised membership takes effect under the applicable project-state restrictions.

### Identity, role and historical activities

- Link readmission to the same person's stable identity.
- Assign the role authorised in the new invitation. Do not automatically reinstate former privileges.
- Preserve and reconnect historical contributions, approvals and activity records.
- Current RBAC determines which historical information the readmitted person may view.
- Preserve the earlier revocation and new admission as separate history events.
- Do not automatically restore expired Audit/Oversight grants, completed/cancelled work or previous task access beyond the new permissions.

Past activities remain preserved. Readmission restores permitted access to them, not a rewritten history or blanket return of the old role.

## 7. Account restoration, email changes and sign-out

### Account restoration

- Restoring a Disabled account requires Enterprise Administrator action and fresh eligibility verification.
- Do not automatically restore expired/revoked project appointments or clear On Hold memberships.
- Membership restoration or readmission follows Sections 5 and 6.

### Email changes

- Verify control of the new address and confirm organisational eligibility.
- Preserve the person's stable identity and historical attribution.
- An email change must not silently create a duplicate identity or bypass current access restrictions.
- An approved email change unlinks every Microsoft or Google sign-in (D150); the person links again with the new address. It does not change the outside mark. Email change itself (D70) is not yet built in the product, so this rule has nothing to attach to until it is.

### Sign-out and session duration

- Sign-out ends the current session.
- Provide a separate **Sign out all sessions** action.
- Configure inactivity and maximum-session durations centrally.
- Recheck permissions when protected information is accessed rather than relying only on permissions at sign-in.

## 8. Audit/Oversight access requests

### Request contents

Record:

- Requested project.
- Purpose.
- Requested scope.
- Start and end dates.

### Approval and access

- Enterprise Administrator, Project Owner or Project Sponsor may approve within their authority.
- Nobody approves their own request.
- Grant only the approved scope and period.
- Expiry or revocation removes that additional access automatically.
- A denied, expired or revoked grant does not remove unrelated valid project permissions.
- Restoring ordinary membership does not automatically restore expired grants.
- Administrator/leadership status is not blanket source access. Project members read shared discussion and ordinary minutes; management roles read restricted minutes only under the configured audience.
- A disabled account cannot exercise a grant, even if its grant period has not expired.

### History

Record access requests, approvals, extensions, revocations and protected discussion access. History and previews must continue to protect restricted information and secrets.

## 9. Role-management safeguards

- Apply the accepted role-management matrix to restoration, revocation and extensions.
- Enterprise Administrator is a backup authority for managing Project Managers, not an automatic reader of project discussions.
- Do not let role changes bypass required-role or small-team separation rules.
- Membership expiry must not silently extend access to preserve required project roles.
- Flag missing required accountability and block project activation/resumption until the required roles are restored, as defined by the membership rules.
- Prevent removal or disabling of the final active Enterprise Administrator without a replacement.

The last-Administrator safeguard applies to product administrative actions. This document does not promise continued access if an external identity or email service becomes unavailable.

## 10. Configuration and locations

- The Enterprise Administrator manages system-wide sign-in/session settings and permitted delegation through System Settings.
- Configure approved passwordless methods, sign-in-link/code validity, inactivity limits and maximum-session durations centrally.
- **Sign-in settings page** (Settings hub, Work rules group, Enterprise Administrators only; C124, C125): the Microsoft connection (tenant ID, application ID, client secret, "Accepts other organisations", Off by default) and the Google connection (client ID, client secret), each with a Test; and everyday emailed codes. Secrets are encrypted with the protected key, never shown again and replaceable. Removing the Microsoft connection is refused while everyday codes are Off; removing the last connection that accepts external partners is refused while "Allow external partners" is On.
- **Access settings page:** "Allow external partners" (C123), Off by default. Before it is turned Off, the page shows how many external partners and open outside invitations there are.
- Registering Kainow with Microsoft and Google is described in INSTALL.md, "Sign-in with Microsoft and Google".
- Project Managers, Owners and Sponsors manage only explicitly delegated project settings within their role authority.
- There is no separate User Settings page; this does not remove the accepted sign-out actions.
- Configuration cannot introduce passwords, bypass explicit invitation/eligibility, fabricate acceptance or remove access history.
- Changes preserve actor, reason, previous/new non-secret settings, effective date/time and policy version.
- Dates and presentation follow UTC+8.

## 11. Superseded interpretations

This document supersedes any earlier interpretation that:

- Audit/Oversight must replace a person's main project role.
- Revoked membership can be restored simply by changing its status or date.
- Re-enabling an account automatically restores every project membership.
- An On Hold membership always needs a new invitation before eligible authorised restoration.
- Invitations are always limited to the same organisation (superseded for external partners by D147).
- Emailed codes are the only sign-in method (refined by D149: Microsoft or Google for everyday sign-in; emailed codes for setup and recovery, and for everyday sign-in only while C124 is On).

Earlier historical records remain preserved. These clarifications do not authorise unrelated changes to existing appointments.

## 12. Detailed design handover

The accepted product decisions are reconciled in this document and the consolidated specification. See [Remaining Design and Verification Register](Kainow-V1.0-Remaining-Design-and-Verification-Register.md) for bounded technical, operational and assessment work. Previously accepted defaults must not be reopened or silently replaced as implementation choices.


## 13. Accepted access defaults and recovery

### Accepted O07 — Administrators, recovery, investigation and grants

Two or more people can be designated Enterprise Administrators, each using a named account with individually attributed actions; no shared administrator account is required. Controlled initial setup uses a one-time invitation and closes after acceptance. Existing active Administrators can restore another eligible Administrator. If none can authenticate, a designated organisational system custodian operates the controlled recovery procedure; there is no public self-service promotion route. Nominate recovery custodian/address and verify the procedure before go-live. Recovery preserves identity/history and does not restore project access automatically.

Detailed investigation findings remain separate from ordinary discussion and limited to authorised investigators/role managers. Affected people receive the decision and appropriate explanation; leadership has no default findings access. If PM is affected, notify eligible Owner/Sponsor, then Administrator with minimal necessary details.

Account disablement blocks all grants. Administrator/authorised grant manager may suspend an independent grant with a reason without creating membership. Restoration is explicit and expiry continues. User-owned schedules pause on disablement; project-owned analysis/digests can continue only with valid authority/configuration, no impersonation and current audience checks.

Sign-in uses single-use emailed code: ten minutes validity and five incorrect attempts. Resend invalidates the old code. Sessions default thirty-minute inactivity/twelve-hour maximum, with warning and recoverable drafts. Administrator approves verified eligible email changes, preserving identity/history and invalidating sessions/codes. Grants default thirty days, maximum ninety per grant/extension unless Administrator changes the maximum; no self-approval/automatic renewal. Independent grants can be suspended directly without creating membership.

## 14. Accepted investigation and security-grant separation

### Q03 — Investigation and quarantined-original security grants (Accepted)

Project access/membership investigations follow existing role-management authority; findings are visible only to named investigators and authorised role managers. This is separate from permission to inspect quarantined originals that may contain secrets.

Inspecting quarantined originals needs a separate time-limited security grant approved by an Enterprise Administrator other than the requester. Project roles and ordinary Audit/Oversight do not suffice. Record purpose, specific records, requester, approver and expiry. Default duration is 24 hours; extension requires fresh approval. Require explicit confirmation before revealing sensitive content and record each inspection. No bulk export, email inclusion or AI processing of quarantined originals. If no independent Administrator is available, access remains blocked until another designated Administrator is available. No emergency self-grant is introduced. Sanitised information can remain available under ordinary permissions.
