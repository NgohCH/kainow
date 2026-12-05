# Signing in, invitations and your account

*For everyone.*

## What this is for

Kainow has no passwords of its own. You sign in with an account you already have: your organisation's Microsoft account if you work for the organisation, or a Microsoft or Google account if you are an **external partner** (someone from another organisation invited to a project). Emailed sign-in codes are kept for first-time setup and for Administrator recovery, and for everyone until an Administrator turns everyday emailed codes Off. You first reach Kainow through an invitation to a project (or, for the first Administrator, a setup link). This chapter covers signing in, invitations, how long you stay signed in, and how to sign out.

## Which way to sign in

| You are | Sign in with |
| --- | --- |
| From the organisation (staff) | **Sign in with Microsoft**, using your organisation's own Microsoft account |
| An external partner | **Sign in with Microsoft** or **Sign in with Google**, using the account for the address you were invited on |
| The first Administrator, during setup | The emailed code from the setup link |
| An Administrator restoring access | The emailed code from the recovery link |

The sign-in page shows your organisation's name and logo, then **Sign in with Microsoft**, then **Sign in with Google** (only when your organisation has set it up), then **Sign in with an emailed code** (only while everyday emailed codes are On, or on a setup or recovery link). If none of them shows, the page says "Ask your Administrator how to sign in."

Start a sign-in in **one tab at a time**. Starting a second sign-in in another tab makes the first one expire.

## Signing in with Microsoft (staff)

1. Choose **Sign in with Microsoft**.
2. Sign in at Microsoft with your work account, as you do for your other work applications.
3. Microsoft asks for the **phone check** your organisation requires (2-step verification, for example a code or an approval on your phone). Your organisation's Microsoft administrator decides this; Kainow does not ask for it separately.
4. Kainow opens where you started: Home, or the page you were on, such as an invitation.

The first time, Kainow links your Kainow account to that Microsoft account. From then on only that Microsoft account signs you in.

Staff always sign in with the organisation's Microsoft account. Choosing **Sign in with Google**, or a Microsoft account from another organisation, is refused with "Use your organisation's Microsoft account."

## Signing in as an external partner

An external partner signs in with **Microsoft** (a work, school or personal account) or **Google**: the account that uses the **email address you were invited on**. External partners never sign in with an emailed code, so the invitation page does not offer one.

1. Choose **Sign in with Microsoft** or **Sign in with Google**.
2. Sign in at Microsoft or Google with the account for your invited address, including any phone check your account asks for.
3. The first time, Kainow links your Kainow account to that account. Afterwards only that account signs you in.

**The one-time code at first link.** If the account is a Microsoft account from another organisation, or a personal Microsoft account, Kainow makes sure the address really is yours: it emails a 6-digit code to the address you were invited on (subject "Confirm linking a sign-in account to Kainow"). The page says "We emailed a 6-digit code to the address on your account. Enter it to finish signing in. It works once and expires in 10 minutes." Type it into **Sign-in code** and choose **Sign in**. This happens once, when the account is first linked, never again. A Google account whose address Google has already confirmed needs no code.

**Turn on 2-step verification.** On your first sign-in Kainow asks once: "Please make sure your Microsoft or Google account has 2-step verification turned on. It protects this project's information." Turn it on in your Microsoft or Google account settings, then choose **Got it**. Kainow does not refuse a sign-in without it, but the project's leaders can see whether your provider reported a phone check at your last sign-in.

If you later lose access to the linked account, ask an Enterprise Administrator to **unlink** it. Your next sign-in then links again under the same rules.

### If your email is not run by Google or Microsoft

You can still use your own work address. A Google account or a Microsoft account is not the same as a Gmail or Outlook mailbox: both let you make a free account whose sign-in name is the address you already have. Your email stays with your own provider; the account only proves who you are and holds your 2-step verification. The invitation email sets out these steps and names only the providers your organisation's Kainow offers.

1. **Already have one?** If your company uses Google Workspace or Microsoft 365, you already have an account for your address. Go to step 3.
2. **Make an account with your address.**
   - Google: go to accounts.google.com/signup and choose the option to use your existing email address, then enter your work address. Google emails a code to that address to confirm it.
   - Microsoft: go to signup.live.com and enter your work address as the account name. Do not make a new outlook.com address. Microsoft emails a code to that address to confirm it.
3. **Turn on 2-step verification** in that account's security settings, and add an authenticator app (Google Authenticator or Microsoft Authenticator) or your phone.
4. **Sign in to Kainow** with **Sign in with Google** or **Sign in with Microsoft**, as your work address. With Microsoft, Kainow emails you the one-time code the first time.
5. **Accept the invitation** from its link.

## Signing in with an emailed code

Emailed codes are for the first Administrator's setup and for Administrator recovery. Until an Administrator turns **everyday emailed codes** Off, people from the organisation may also use them every day; after that, a code is sent only for a setup or recovery link.

![The sign-in page](images/sign-in.png)

1. Open Kainow and choose **Sign in with an emailed code** (where it shows).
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

## When a Microsoft or Google sign-in fails

Kainow sends you back to the sign-in page with one of these messages. None of them says whether an account exists.

> **Kainow says:** "Kainow could not sign you in with that account. Use the Microsoft or Google account for the address you were invited on, or ask the person who invited you."\
> **Why:** the account you used is not the one for your invited address, another account is already linked to you, or your account is disabled or locked.\
> **What to do:** sign out of Microsoft or Google, sign in with the account for your invited address, and try again. If it still fails, ask the person who invited you or an Administrator.

> **Kainow says:** "Use your organisation's Microsoft account."\
> **Why:** you are from the organisation, and you used Google or a Microsoft account from another organisation.\
> **What to do:** choose **Sign in with Microsoft** and use your work account.

> **Kainow says:** "We emailed a 6-digit code to the address on your account. Enter it to finish signing in."\
> **Why:** this is not a failure: it is the one-time code at first link (above).

> **Kainow says:** "That sign-in took too long. Start again."\
> **Why:** more than 10 minutes passed, the sign-in was finished in a different browser, or a second sign-in was started in another tab.\
> **What to do:** start again, in one tab.

> **Kainow says:** "Kainow could not reach Microsoft or Google just now. Try again in a few minutes; if it keeps happening, tell your Administrator."\
> **Why:** the connection between Kainow and Microsoft or Google is not working. Administrators are told automatically.

> **Kainow says:** "Too many sign-ins at once. Wait a minute and try again."\
> **Why:** many sign-ins came in at the same moment.\
> **What to do:** wait a minute.

## Accepting an invitation to a project

Everyone except Administrators joins Kainow through a project invitation. People at your organisation's email domains can be invited to any role. While the Administrator allows external partners, people from other organisations can be invited too, as Members only (see [People and roles](15-people-and-roles.md)).

1. Open the invitation email and follow its link. The **Invitation** page says which project, which role, from when and (if set) until when, and when the invitation expires. The invitation email to an outside address also explains, step by step, how to sign in with a Google or Microsoft account that uses that address, including how to make one for an address whose email is not run by Google or Microsoft (see [If your email is not run by Google or Microsoft](#if-your-email-is-not-run-by-google-or-microsoft)).
2. If you are not signed in, Kainow asks you to sign in with the address the invitation was sent to: with Microsoft (staff), or with Microsoft or Google (external partners). A new person's account is made the first time they sign in.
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

- **After 30 minutes without use**, you are signed out. Using Kainow means typing, clicking, scrolling or touching the screen in any Kainow tab. A page that updates by itself (the bell, a discussion) does not count, so a tab left open is still signed out.
- **Two minutes before** that happens, Kainow shows "You'll be signed out in 2 minutes." with the time left and a **Stay signed in** button. Choose it (or press Escape) to carry on. If you are working in another Kainow tab, the warning in an idle tab goes away by itself.
- **However much you use it**, a session ends **12 hours** after sign-in.
- When the session has ended, the next thing you do takes you to the sign-in page, which says "Your session ended. Sign in again to carry on." After you sign in, Kainow opens the page you were on.
- **Text you were typing in a form is not kept** when the session ends (in this version). Typing counts as using Kainow, so this happens only if you leave a form half-filled for more than 30 minutes, or at the 12-hour limit. Save longer work as you go.

These times (30 minutes, 2 minutes, 12 hours) are fixed in this version; an Administrator cannot change them.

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

**Administrator recovery.** If every Enterprise Administrator is locked out, whoever looks after the Kainow server, with the organisation's recovery custodian, sends an Administrator a one-time recovery link (email subject "Restore your Kainow Administrator access"). Like the setup link, it signs in with an emailed code, even when everyday emailed codes are Off.

## Related

[Kainow in ten minutes](01-kainow-in-ten-minutes.md) · [Rules you will meet](rules-you-will-meet.md) · [My profile and display choices](25-my-profile-and-display.md)
