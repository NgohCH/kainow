# Safari check (by hand)

Kainow supports the current and previous major Safari on Mac, iPhone and iPad (decision D124). Safari only runs on Apple devices, so it cannot be checked automatically on the Windows development PC: the automated run uses the WebKit engine, which is close to Safari but is not Safari. This checklist is the Safari check. It is written for the Product Owner; no programming is needed.

**Time:** about 10 minutes to start the test installation on the PC, then about 20 minutes per device (Mac, iPhone, and iPad if you have one), and 5 minutes to undo. About 55 minutes for a Mac and an iPhone; Part C2, when real sign-in is set up, about 10 minutes more per device.

**What you need:** the development PC, a Mac and/or an iPhone or iPad on the **same Wi-Fi or office network** as the PC, and this page open on the PC.

Everything you will see is dummy data: the organisation is "Example Organisation" and every person is `load-NNN@example.org`. No real email is sent and no AI is used.

---

## Part A. Start the test installation on the PC

You start a separate, throwaway copy of Kainow on the PC that the Apple device can open over the local network. It does not touch the real Kainow or its data.

1. On the PC, open **PowerShell** (Start menu, type `PowerShell`, open **Windows PowerShell**, not "as administrator").
2. Go to the Kainow folder the builder named, then into `app`:

   ```
   cd <the Kainow folder the builder gave you>\app
   ```

3. Make the throwaway database (the test database container `kainow-testdb` must be running in Docker Desktop):

   ```
   docker exec kainow-testdb createdb -U postgres kainow_safari_check
   ```

4. Set this window's settings. These last only while this PowerShell window is open:

   ```
   $ip = (Get-NetIPConfiguration | Where-Object IPv4DefaultGateway | Select-Object -First 1).IPv4Address.IPAddress
   $env:DATABASE_URL = "postgres://postgres:test@127.0.0.1:55432/kainow_safari_check"
   $env:AUTH_SECRET = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
   $env:PORT = "3312"
   $env:APP_URL = "http://${ip}:3312"
   $env:COOKIE_SECURE = "false"
   $env:LOG_SIGN_IN_CODES = "true"
   $env:KAINOW_RELEASE_API = "http://127.0.0.1:9"
   "Open this on the Apple device: http://${ip}:3312"
   ```

   The last line prints the address to open, for example `http://192.168.1.23:3312`. **Write it down.**

   Why these settings: Kainow is reached by the PC's address on the local network (`APP_URL`); it is plain `http`, so the sign-in cookie must not require a secure connection (`COOKIE_SECURE=false`, for this check only); sign-in codes are shown in this window instead of being emailed (`LOG_SIGN_IN_CODES=true`).

5. Build it, set up the database and fill it with the test data (about 3 minutes):

   ```
   npm run build; npm run build:web; npm run migrate; node dist/loadtest/load-test-cli.js --seed
   ```

   The last line should end with `Seeded in … s: 200 people, 40 projects …`. A warning about "No protected key" is expected.

   Then add a finished AI reading of one note, with three decisions waiting for review (no AI is used; one decision per device):

   ```
   node ..\tests\browsers\review-run.mjs 3
   ```

   It should say `A finished AI run with 3 decisions to review is on "Meeting notes 6.1" in Load Project 06`.

6. **Do this only on your home or office network, never on public Wi-Fi** (a café, hotel or airport): the rule lets in every device on the same network. Let the Apple device in through the Windows firewall. This needs an administrator: open a **second** PowerShell window **as administrator** (Start menu, type `PowerShell`, right-click, **Run as administrator**) and run:

   ```
   New-NetFirewallRule -DisplayName "Kainow Safari check" -Direction Inbound -Protocol TCP -LocalPort 3312 -RemoteAddress LocalSubnet -Action Allow -Profile Any
   ```

   Then close that administrator window. The rule lets in only devices on the same local network (`LocalSubnet`), and only on port 3312; Part E removes it. If the Apple device still cannot open the page in Part C, tell the builder.

7. Back in the first window, start Kainow and **leave this window open** for the whole check:

   ```
   node dist/main.js
   ```

   It is ready when it shows `kainow api listening on 3312`. (If Windows shows a "Windows Security Alert" about Node.js, choose **Cancel**: the rule from step 6 already lets the Apple device in.) The sign-in codes will appear in this window as lines like `load-001@example.org: 123456`.

Kainow now listens on all of the PC's network addresses on port 3312, including its local network address; the firewall rule lets in the local network only. Again: only on your home or office network, never on public Wi-Fi.

*(If the builder has instead set up the test installation on a cloud machine, skip Part A and Part E: open the address the builder gives you.)*

## Part B. Read the Safari version

Write the exact version in the result table (Part D).

- **Mac:** open Safari, then in the menu bar **Safari › About Safari**. Write the version, for example `26.1 (21622.2.11)`. Also note the macOS version: **Apple menu › About This Mac**.
- **iPhone or iPad:** Safari's version is the iOS (or iPadOS) version. Open **Settings › General › About** and write the **iOS Version** (or **iPadOS Version**), for example `26.1`.

## Part C. The journey

Do these steps on each device, in Safari, one after the other. After each step, write **OK** in the box if what should appear appeared, or write what happened instead. If something looks broken (text on top of other text, a button that does nothing, a red error message, a page that stays on "Loading"), write it down, take a screenshot if you can, and carry on with the next step.

On an iPhone or a narrow iPad window the side menu is folded away: tap **Menu** at the top left to open it.

| # | What to do | What should appear | As expected / what happened |
|---|---|---|---|
| 1 | Open Safari and type the address from Part A (for example `http://192.168.1.23:3312`). | "Example Organisation", "Sign in to Kainow" and a **Work email** box. (No **Sign in with Microsoft** or **Google** buttons: this test copy has neither set up. They are checked in Part C2.) | |
| 2 | Type `load-001@example.org` in **Work email** and tap **Email me a sign-in code**. Look in the PowerShell window on the PC for the last line `load-001@example.org: NNNNNN`. Type those 6 digits in **Sign-in code** and tap **Sign in**. | Home: a greeting ("Good morning, Load" or similar) with **Arrange my page** beside it, then number boxes, charts, and the lists **Needs you**, **My tasks** and **My projects**. (If no code appears, wait one minute and tap **Use a different email**, then ask again.) | |
| 3 | Tap **Projects** in the side menu (on an iPhone or a narrow iPad window, tap **Menu** at the top left first). | **Projects**, with Load Project 01 in the table. | |
| 4 | Tap **Load Project 01**. | The title **Load Project 01**, a row of tabs under it, and a box **About**. | |
| 5 | Tap the **Work** tab. | **Tasks** as a board: columns **Not started**, **In progress**, **Blocked** and **Completed**, each with a count, and the tasks as boxes in them (on an iPhone, one column at a time: choose another in **Column**). **Completed** is folded; tap it to open it. If **View** says **List**, choose **Board**. | |
| 5a | Tap the name of a task in a box. | A panel with the task's details and its buttons, beside the board (below it on an iPhone), with **Open full page** and **Close**. Tap **Close**: the panel goes and the task's box is where it was. | |
| 5b | Under **Tasks**, choose **By assignee** in **Columns**, then **By status** again; then choose **List** in **View**. | One column per person, then the status columns again, then a table of tasks. | |
| 6 | In the list, find a task that has a **Block** button (an "In progress" task). Tap **Block**, type `Waiting for the Safari check` in **Why is it blocked?**, and tap the **Block** button under it. | "Block: done." and that task now shows **Blocked**. | |
| 6a | On the **Work** tab, tap the name of the first task. | The task's own page: its name, what its status means, **Description**, **Source**, **History**. **Back to Work** goes back to the list. Choose **Board** in **View** again. | |
| 7 | Tap the **Discussion** tab, then the first discussion (for example "The survey plan, part 3"). Type `Safari check comment` in **Write a message** and tap **Post**. | Your comment appears at the end of the messages, with your name (Load Person 001). | |
| 8 | Go back to Load Project 01 (**Projects**, then **Load Project 01**), tap the **Notes** tab, then the first note (for example "Meeting notes 1.8"). | The note's title as the page heading and the text of the notes. | |
| 9 | Tap **Projects**, then **Load Project 06**, the **Notes** tab, then the note **Meeting notes 6.1**. Under **Proposals from this version**, tap **Review**. | **Review proposals** inside the project: three decisions found in the notes (for example "Review the … figures before the next meeting"), each with the passage it quotes, and the notes beside them (on an iPhone, tap **Show in the notes** under a decision, then **Back to proposal**). A red box asking for the meeting date is expected; leave it. | |
| 10 | On a decision that still has an **Authorise** button, tap **Authorise**. A form opens; tap the **Authorise** button at its foot. | That decision now shows **Authorised: open the decision** (tap it: the decision's row on the **Work** tab), and the count at the top says one more approved. | |
| 11 | Tap **Projects**, then **Load Project 06**, then the **Proposals** tab. Scroll down to **Proposals from people**. On one "Proposed: change the …" proposal, tap **Authorise**, then the **Authorise** button at the foot of the form. | "Authorised: it is now on the Work tab.", and that proposal now has a link "authorised: open the decision". | |
| 12 | Tap **Home** in the side menu, then **All … ›** at the foot of the **Needs you** list. | The **Needs you** page: columns (such as **Overdue** and **Due soon**) with a box for each item, under its project's name. In **View**, choose **By project**: one box per project; then **Board** again. | |
| 12d | Tap **Home**, then **Arrange my page**. Drag one chart by its handle to another place among the charts (on an iPhone or iPad, drag with your finger on the handle), then tap **Move later** on a number box, then **Done**. | A banner "Arranging your page"; the chart lands where you let go and the page does not scroll away while you drag; the number box moves one place later; after **Done** the new order stays when you reload the page. | |
| 12e | Tap a number on Home, for example the number in a box under **My work**. | The page behind that number opens (such as **Needs you** showing that kind only, or **My tasks**). | |
| 12b | Tap **My tasks** in the side menu. In **View**, choose **Board**, then **By project**, then **Due date**, then **Board** again. | The same tasks as columns of boxes, then one box per project, then a table by due date. | |
| 12c | Tap the button with your name, then **My profile**. Under **Light or dark** choose **Dark**, under **Side menu** **Dark, in the scheme colour**, and under **Spacing** **Compact**. Look at Home and at the **Work** tab of Load Project 01, then choose **Light**, **Light** and **Comfortable** again. | The pages turn dark with a dark side menu and closer rows, then back to white pages and a light side menu that lists your projects under **Your projects**. Text is easy to read in both. | |
| 12a | Tap the button with your name, then **My profile**. Under **Tab style** choose **Grey dividers**, then **Tinted dividers**, then **Boxes**, looking at **Load Project 01** after each. | Your name, email, **Projects and roles** and **Past roles**; the tabs change each time, and the open tab is clear in every style. | |
| 13 | Tap **Projects**, then **Load Project 01**. | The project's Overview, with **Figures** (numbers of tasks, decisions, questions, risks). | |
| 14 | Tap **Analytics** in the side menu. | **Analytics**, with **Saved views** and charts or figures under it. | |
| 15 | Tap **Operations** in the side menu. | **Operations**, with a **Backups** box ("No backup yet" is expected on this test copy). | |
| 15a | Scroll to the foot of any page and tap **About this test release**, then go back and tap **About Kainow, its licence and source code**. | **About this test release**: the version, **Known issues** (a table and lists), **What to try** with links to the user guide, and **How to send feedback**. Then **About Kainow** with the licence and a source code link. | |
| 16 | Tap the button with your name (top right), then **Sign out**. | The sign-in page again ("Sign in to Kainow"). | |

Also try, on the iPhone or iPad: turn the device sideways on one or two pages, and pinch to zoom. Note anything that does not fit or cannot be reached.

## Part C2. Microsoft and Google sign-in (only once real sign-in is set up)

This part needs an installation where an Administrator has set up **Microsoft** and **Google** sign-in with real registrations (the release run's real-provider checks, runbook Task 17). The throwaway copy from Part A cannot do it. Safari blocks some cookies that other browsers allow, so this is the part most likely to differ. Use the address of that installation and a real account for each provider.

| # | What to do | What should appear | As expected / what happened |
|---|---|---|---|
| C2-1 | Open the installation's address. | The organisation's logo and name, **Sign in with Microsoft**, and **Sign in with Google** if it is set up. | |
| C2-2 | Tap **Sign in with Microsoft** and sign in with a staff account of the organisation. | Microsoft's own sign-in page, then back in Kainow on Home, signed in. No loop back to the sign-in page. | |
| C2-3 | Sign out. As an external partner invited to a project, tap **Sign in with Google** (or Microsoft with an account from another organisation) and sign in. | Google's page, then Kainow: the first time, the invitation to accept and the reminder to turn on 2-step verification; afterwards, Home. | |
| C2-4 | Open the project's **People** tab. | The external partner's name with **External Partner** and the domain of their address. | |

The automated browser run (`tests/browsers/smoke.mjs` with `KAINOW_FAKE_PROVIDER`, WebKit included) already walks the external-partner steps with a stand-in provider; this part checks that real sign-in works in Safari itself.

## Part D. The result to send back

Copy this table into your reply to the builder, one row per device. In "Steps" write **all OK** or the step numbers that were not as expected; put what happened in "Notes". The builder records it in the browser matrix (`docs/operations/browser-matrix.md`).

```
| Device (model) | Mac/iOS/iPadOS version | Safari version | Date | Steps | Notes |
|---|---|---|---|---|---|
| Mac (e.g. MacBook Air) | macOS … | … | … | all OK / 6, 9 not as expected | … |
| iPhone (e.g. iPhone 15) | iOS … | same as iOS | … | … | … |
| iPad (if checked) | iPadOS … | same as iPadOS | … | … | … |
```

## Part E. Undo everything on the PC

When every device is done:

1. In the PowerShell window where Kainow runs, press **Ctrl+C** to stop it.
2. Remove the throwaway database (in the same window):

   ```
   docker exec kainow-testdb dropdb -U postgres kainow_safari_check
   ```

3. Close the PowerShell window. Its settings (including `COOKIE_SECURE=false` and the network address) end with it; nothing was written to a settings file.
4. Remove the firewall rule: open PowerShell **as administrator** again and run

   ```
   Remove-NetFirewallRule -DisplayName "Kainow Safari check"
   ```

   then close it.
5. Optional, on each Apple device: forget the test site. Mac: **Safari › Settings › Privacy › Manage Website Data**, search for the address and **Remove**. iPhone/iPad: **Settings › Apps › Safari › Advanced › Website Data** (on older iOS, **Settings › Safari › Advanced › Website Data**), find the address and swipe to delete.

The PC is then as it was before the check.
