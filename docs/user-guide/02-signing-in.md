# Signing in, invitations and your account

*For everyone.*

## What this is for

Kainow has no passwords. You sign in with a short code that Kainow emails to your work address. You first reach Kainow through an invitation to a project (or, for the first Administrator, a setup link). This chapter covers both, how long you stay signed in, and how to sign out.

> **Coming in a later update:** signing in with a Microsoft or Google account, and people from other organisations taking part in projects. This chapter will describe them once they arrive.

## Signing in

![The sign-in page](images/sign-in.png)

1. Open Kainow. The sign-in page shows your organisation's name and logo.
2. Enter your **Work email** and choose **Email me a sign-in code**.
3. Kainow says: "If … has an account, a 6-digit code is on its way. It works once and expires in 10 minutes."
4. Open the email (subject "Your Kainow sign-in code"), type the code into **Sign-in code** and choose **Sign in**.

Chose the wrong address? Choose **Use a different email**.

Kainow gives the same answer whether or not an address has an account, so the page never reveals who uses Kainow. Some things also happen without a message:

- Kainow sends at most one code a minute to the same person. Asking again sooner sends nothing.
- A new code replaces any earlier unused one. Always use the code in the most recent email.
- After five wrong codes in a row, the account is locked for 30 minutes. During that time no code is sent, and the page still says one is on its way.

These sign-in values (10 minutes, five tries, 30 minutes) are fixed in this version; an Administrator cannot change them.

> **Kainow says:** "Invalid or expired code"\
> **Why:** the code was mistyped or expired, a newer code replaced it, or the account is locked.\
> **What to do:** ask for a new code and use the latest email. If it still fails, wait 30 minutes.

> **Kainow says:** "Too many sign-in requests. Wait a minute and try again."\
> **Why:** many sign-in requests came from your network in a short time.\
> **What to do:** wait a minute.

> **Kainow says:** "Cannot reach the Kainow server. Check that it is running, then try again."\
> **Why:** your browser cannot reach Kainow.\
> **Who can help:** your Administrator, if it keeps happening.

## Accepting an invitation to a project

Everyone except Administrators joins Kainow through a project invitation. Only people at your organisation's email domains can be invited.

1. Open the invitation email and follow its link. The **Invitation** page says which project, which role, from when and (if set) until when, and when the invitation expires.
2. If you are not signed in, Kainow asks you to sign in with the address the invitation was sent to. A new person's account is made the first time they ask for a code.
3. Choose **Accept** or **Decline**.
   - Accepted, and the role starts today: the project opens.
   - Accepted, and the role starts later: "Accepted. Your role starts on …; the project will appear then."
   - Declined: "Declined. The person who invited you can reassign the role."

An invitation lasts **7 days** by default (an Administrator can set 1 to 30 days). A newer invitation for the same role replaces the old link.

A special invitation asks you to **take over as Project Manager**. When you accept it, you become Project Manager from that day, and the previous Project Manager steps down to the role they chose.

> **Kainow says:** "This invitation has expired. Ask for a new one."\
> **Who can help:** the person who invited you can choose **Send again** on the project's People tab.

> **Kainow says:** "This invitation was sent to a different email address."\
> **What to do:** sign out, then sign in with the address in the invitation.

> **Kainow says:** "Invitations cannot be accepted while the project is Deferred or Closed."\
> **What to do:** accept after the project is resumed or reopened. Declining still works.

> **Kainow says:** "This invitation link is no longer valid."\
> **Why:** it was withdrawn, replaced by a newer one, or already answered.

## How long you stay signed in

- A session lasts **12 hours** from sign-in. Working in Kainow does not extend it.
- There is no warning before it ends. When it has ended, pages show **Unauthorized** when you try to do something. Reload the page and sign in again.
- Text you were typing in a form may be lost when the session ends, so save longer work as you go.

> **Kainow says:** "Missing or wrong anti-forgery token. Reload the page and try again."\
> **Why:** the page was opened under an earlier sign-in, for example before you signed in again in another tab.\
> **What to do:** reload the page.

## Signing out

Open the person menu (your name, top right):

- **Sign out** ends the session in this browser.
- **Sign out everywhere** ends your sessions on every device, for example if you left yourself signed in on a shared computer.

If you have unsaved text in a form, your browser asks first whether to leave the page.

## When an account is disabled

When someone leaves, an Enterprise Administrator disables their account. Disabling:

- signs them out everywhere and cancels any sign-in code;
- puts every project role they hold **On Hold**, so they have no access;
- tells each Project Manager concerned (or, if the person was the Project Manager, the Owner and Sponsors) so they can look into it.

Nobody is ever deleted, so the history stays complete. If the account is enabled again, the person can sign in, but their project roles stay On Hold until someone who manages the role restores it on the project's **People** tab. See [People and roles](15-people-and-roles.md).

## The first Administrator's setup link

Whoever installs Kainow sends the first Enterprise Administrator a one-time **setup link**, valid for 7 days. It opens the sign-in page with the line "You are setting up Kainow as its first Enterprise Administrator. …" After signing in, the Administrator registers the organisation. See [Your first week as an Enterprise Administrator](quick-start-administrator.md).

> **Kainow says:** "This setup link has been used. Sign in instead."

> **Kainow says:** "This setup link is no longer valid. Ask whoever installed Kainow to run the setup command again."

Until the organisation is registered, everyone else who signs in sees "Kainow is being set up. Try again later."

## Related

[Kainow in ten minutes](01-kainow-in-ten-minutes.md) · [Rules you will meet](rules-you-will-meet.md) · [My profile and display choices](25-my-profile-and-display.md)
