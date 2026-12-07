# Kainow pre-flight checklist

A tick list for the person who installs Kainow and for the first Enterprise Administrator. Work through it from top to bottom. Each line names the section of `INSTALL.md` that says how; this list only says **what** must be true and **when**. Print it or copy it into your own change record, and tick each line as you go.

There are four stages:

| Stage | When |
| --- | --- |
| A. Before you install | Before you type the first command |
| B. Install day | The day you run `docker compose up` |
| C. Within 14 days | Before the 14th day after the organisation is registered in Kainow |
| D. Before go-live | Before real users and real projects |

## A. Before you install

**The server**

- [ ] A Linux VM (Ubuntu Server 24.04 LTS) or a Windows VM with WSL 2 and Docker Engine inside Ubuntu, prepared as in "Where to install".
- [ ] At least 4 virtual CPUs and 8 GB of memory ("Where to install", "Recommended VM size").
- [ ] A **second disk or a network share for backups**, not on the database's disk ("Backups", step 1).
- [ ] The server's clock is right and keeps time (NTP). Reminders, backups and updates follow it.
- [ ] Docker Engine with the Compose plugin, version 24 or later ("What you need").

**The address and the network**

- [ ] The address people will use (`APP_URL`), and how Kainow gets HTTPS: Cloudflare Tunnel or the `proxy` profile ("Giving Kainow an HTTPS address").
- [ ] The firewall lets the server reach Microsoft Graph and its sign-in service, if you will use Microsoft 365 email, storage or sign-in.
- [ ] The database is never published to the network: `compose.yaml` gives `db` no port, and you will not add one ("The database accounts", requirement 3).

**People and accounts**

- [ ] Who is the **first Enterprise Administrator**, and who is the **second** (the go-live checklist needs two).
- [ ] Who is the **recovery custodian**: the person who keeps the recovery copies of the keys, apart from the server ("Recovery custodian").
- [ ] Email: a Microsoft 365 sender mailbox with an auto-reply saying it is not monitored, or an SMTP server ("Microsoft 365 email").
- [ ] Optional: a SharePoint or OneDrive area for source files ("Storage in SharePoint or OneDrive"), and Microsoft or Google sign-in ("Sign-in with Microsoft and Google").

**The release**

- [ ] The newest release tag, and the release key's `SHA256:` fingerprint from `INSTALL.md` and the release page. You will compare them before installing ("Get the code at a signed release", step 2).

## B. Install day

**Get the code**

- [ ] The release is cloned and checked out at its tag, the key in `release/release-signers` matches the published one, and `verify-tag` says `Good "git" signature for kainow-release` ("Get the code at a signed release").

**Fill in `.env`** ("Install", step 1). Make every password with the commands given there; never reuse one.

- [ ] `POSTGRES_PASSWORD`: letters and digits only. This is the database superuser's password. It stays in `.env` on this server and nowhere else.
- [ ] `KAINOW_APP_DB_PASSWORD`: letters and digits only, **at least 24 characters**, different from `POSTGRES_PASSWORD`. This is the limited account api and worker log in with. **Kainow does not start without it** ("The database accounts").
- [ ] `AUTH_SECRET`: at least 32 characters. Choose it once and keep it.
- [ ] `APP_URL`: the address people will use.
- [ ] Email: the four Microsoft 365 lines, or `SMTP_URL` and `SMTP_FROM`. `LOG_SIGN_IN_CODES` and `NODE_ENV=development` only on a trial computer, never on a real installation.
- [ ] `KAINOW_BACKUP_DIR`: the backup folder from stage A, owned by uid 1000 ("Backups", step 1).
- [ ] On a server that will take updates: `KAINOW_INSTALL_DIR`, `KAINOW_UID`, `KAINOW_GID` and `DOCKER_GID` ("Updates", step 1).
- [ ] `.env` is readable only by the account that runs Docker: `chmod 600 .env`.
- [ ] Nothing changed in `compose.yaml`. Local changes go in `compose.override.yaml` ("Local changes").

**Start and sign in**

- [ ] `docker compose up -d --build` finished, and `docker compose ps` shows `api`, `worker` and `db` running ("Install", step 2).
- [ ] The setup invitation was sent to the first Administrator ("Install", step 3).
- [ ] The starting AI spend settings are saved ("Install", step 4).
- [ ] The first Administrator signed in and finished **Set up your organisation**: name, email domains, at least one department. **The 14 days for backups start now.**

**Check the database accounts** ("The database accounts", "How to check")

- [ ] `kainow|t` and `kainow_app|f` from the first check command.
- [ ] `kainow_app` listed by the second check command while Kainow runs.

**Keys**

- [ ] The protected key is created, mounted on `api`, `worker` and `ops`, and both are restarted ("Protected key").
- [ ] The backup key is created and mounted on `ops` only ("Backups", step 2).
- [ ] A recovery copy of **each** key is with the recovery custodian, apart from the server and apart from the backups. The two copies are kept apart from each other.

## C. Within 14 days

In Kainow, the **Setup guide** (side menu) shows stages B to D live: Kainow ticks each line it can see done, and counts down the 14 days until the first backup succeeds.

Kainow gives a new installation **14 days** from registering the organisation to make its first successful backup. It stays quiet for the first 10 days. From day 10, each Enterprise Administrator gets one reminder a day, by email and in Kainow, with the date and the days left. From day 14, a missing backup is an urgent alert and a warning band across every Administrator page, until a backup succeeds. **Updates are refused until a backup succeeds**, during the 14 days too.

- [ ] The first backup made by hand succeeded: `run <id> succeeded` ("Backups", step 3).
- [ ] The three backup and storage-check lines are in the server's crontab ("Backups", step 4).
- [ ] The next day, **Operations** shows backups **Healthy** and a fresh reading for each disk ("Backups", step 5).
- [ ] A restore drill passed ("Backups", step 6). The go-live checklist ticks its backups step only after this.
- [ ] The updater's settings and crontab are in place, and **Operations** shows a check from the last 24 hours ("Updates", steps 1 and 2).
- [ ] Windows VM only: storage readings continue after a restart with nobody signed in ("Where to install", Windows VM).

## D. Before go-live

The go-live checklist in Kainow (**Settings › Go-live checklist**) is the in-app record of this stage; the **Setup guide** shows it with the server lines beside it, and records two lines only a person can confirm: the keys' recovery copies and the HTTPS sign-off. It ticks most steps itself. These lines match it, plus what it cannot see.

- [ ] A second Enterprise Administrator is appointed.
- [ ] The recovery custodian is recorded on the Organisation page, and `recover-admin --dry-run` was tested on the server ("Recovery custodian").
- [ ] A test email arrived.
- [ ] The working weekdays and this year's holidays are set.
- [ ] Daily encrypted backups run and a restore drill passed (stage C).
- [ ] A real department exists, real users are admitted, and the first real project is Active.
- [ ] Optional steps are done or skipped on purpose: Microsoft sign-in, logos, storage.
- [ ] The updater ran in the last 24 hours.
- [ ] **Also needed before the checklist closes**: the protected key is installed, and api and worker run on their own limited database account. If the checklist lists either, fix it first.
- [ ] HTTPS works at `APP_URL`, and the firewall, the network design and any external scan are signed off by whoever is responsible ("What this does and does not protect").
- [ ] The trial data is either kept or cleared on purpose ("Going live", "Optional: a clean start").

When every line is ticked, keep this list with the installation's records.
