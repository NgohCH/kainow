# Installing Kainow on one computer (December 2026 MVP)

This starts Kainow with Docker Compose: a PostgreSQL database, the Kainow server (which also serves the review screen) and the background worker that talks to the AI. It is for one computer, reached at `http://localhost:3000`. There is no HTTPS and nothing is reachable from other computers until you give Kainow an HTTPS address (see "Giving Kainow an HTTPS address"). Which computer to use, and how to prepare it, is in "Where to install".

**Status: first built and run on 8 November 2026** on Windows 11, with Docker Desktop 29.9.2 (WSL 2 engine) and Compose 5.6.1. These steps worked as written: the build, the migrations, creating the administrator, saving the spend settings, signing in at `http://localhost:3000` in a browser, uploading a Word document, the Windows backup, and every step of "Check that it works" below. One extraction of a synthetic note with the real `gpt-6.1-sol` returned 11 proposals, all quotes found, for MYR 0.06. If a step fails on your computer, I want to hear about it. The projects steps (6 and "Check that it works" 2–6) were walked through on the same install later that day, with four test accounts.

## Windows

The PowerShell lines in this guide were run in Windows PowerShell 5.1 on 8 November 2026 and work as written. The repository now forces Linux line endings (`.gitattributes`), so a Windows checkout does not break files inside the containers. If you cloned before that was added and see odd errors such as `\r` in a message, clone again. These PowerShell lines are for Docker Desktop (see "Docker Desktop instead (an alternative)" below). On a Windows VM set up as in "Where to install" (WSL 2 with Docker Engine inside Ubuntu), every command in this guide is typed in the Ubuntu shell, as on Linux, and the Mac or Linux form of each command applies.

## Where to install

Kainow v0.1 is supported on two kinds of computer (decision D157). Both run the same Compose stack; only the preparation differs.

- **A Linux VM**: Ubuntu Server 26.04 LTS with Docker Engine and its Compose plugin.
- **A Windows VM**: Windows Server 2025 or Windows 11, with WSL 2 and Docker Engine **inside** its Ubuntu 26.04 distribution (not Docker Desktop). This is the setup the release checks use for Windows.

Docker Desktop stays possible for a trial, with its licence condition (below). Managed container services are not supported: Kainow is a Compose stack on one VM.

**Recommended VM size: 2 virtual CPUs and 4 GB of memory**, for an organisation of up to about 200 people. In the load test (`docs/performance/2026-12-review.md`) the whole stack used about 500 MB and under a tenth of one CPU at the expected pace, and about 600 MB at six times that pace, so 4 GB leaves room for the update build, a backup or restore drill, and the operating system. The database memory settings in `compose.yaml` are sized for it ("Database memory"). A larger organisation, or one that wants more headroom, can use 4 virtual CPUs and 8 GB and raise those settings. A 2 GB VM may also do for up to 200 people, but that has not yet been confirmed on a real VM. Keep the database disk well above the safe floor (see "Disk space and protective read-only mode"), and give the backups a second disk or a network share.

**Status (13 December 2026):** the guide names Ubuntu 26.04 LTS, the newest LTS, since 13 December 2026 (it named 24.04 before); Docker publishes its packages for 26.04, and WSL installs it as `Ubuntu-26.04`. The commands below follow Docker's and Microsoft's published steps for these versions. They have not yet been run end to end on a clean VM; the release checks for v0.1.0 do that and correct this section where needed.

### Making the Linux VM on Hyper-V (a Windows host)

Skip this if you already have an Ubuntu 26.04 VM. On a Windows 11 Pro or Windows Server computer with Hyper-V turned on, these steps make one with the recommended size and a second disk for backups. They were run on 13 December 2026 with `ubuntu-26.04.1-live-server-amd64.iso` from ubuntu.com.

1. **Make the VM**, in PowerShell as administrator. Change the ISO path to where you saved it; the VM's files go in `C:\HyperV\kainow`:

   ```powershell
   $vm = 'kainow'; $dir = 'C:\HyperV\kainow'
   New-Item -ItemType Directory -Force $dir | Out-Null
   New-VM -Name $vm -Generation 2 -MemoryStartupBytes 4GB -NewVHDPath "$dir\system.vhdx" -NewVHDSizeBytes 80GB -SwitchName 'Default Switch' -Path $dir
   Set-VM -Name $vm -ProcessorCount 2 -StaticMemory -AutomaticCheckpointsEnabled $false -AutomaticStartAction Start -AutomaticStopAction ShutDown
   Set-VMFirmware -VMName $vm -SecureBootTemplate MicrosoftUEFICertificateAuthority
   New-VHD -Path "$dir\backups.vhdx" -SizeBytes 100GB -Dynamic | Out-Null
   Add-VMHardDiskDrive -VMName $vm -Path "$dir\backups.vhdx"
   Add-VMDvdDrive -VMName $vm -Path 'C:\path\to\ubuntu-26.04.1-live-server-amd64.iso'
   Set-VMFirmware -VMName $vm -FirstBootDevice (Get-VMDvdDrive -VMName $vm)
   Start-VM $vm; vmconnect localhost $vm
   ```

   The Secure Boot template must be `MicrosoftUEFICertificateAuthority`: with the default Windows template, Ubuntu does not start. Automatic checkpoints are off because a checkpoint taken while the database runs is not a safe backup; Kainow makes its own backups.

2. **Install Ubuntu** in the window that opens. Install it on the 80 GB disk only (leave the 100 GB disk alone), and tick **Install OpenSSH server**. Note the user name you choose: you sign in with it over SSH. When the installer says "Reboot now", press Enter.

3. **Take out the ISO and boot from the disk**, back in PowerShell as administrator (otherwise the VM starts the installer again):

   ```powershell
   $vm = 'kainow'
   Set-VMDvdDrive -VMName $vm -Path $null
   Set-VMFirmware -VMName $vm -FirstBootDevice (Get-VMHardDiskDrive -VMName $vm | Where-Object Path -like '*system.vhdx')
   ```

4. **Connect over SSH.** Sign in at the VM's window and run `ip -4 addr show eth0` to see its address. Then, from PowerShell on the host: `ssh <user>@<address>`. On the Default Switch the address can change when the host restarts; check it again if SSH stops connecting.

5. **Prepare the backup disk**, inside the VM. Check that the 100 GB disk is `sdb` and has no partitions with `lsblk`, then:

   ```
   sudo mkfs.ext4 -L kainow-backups /dev/sdb
   sudo mkdir -p /srv/kainow-backups
   echo 'LABEL=kainow-backups /srv/kainow-backups ext4 defaults,nofail 0 2' | sudo tee -a /etc/fstab
   sudo mount -a && df -h /srv/kainow-backups
   ```

   `nofail` lets the VM start even if that disk is missing. "Backups" below uses this folder.

6. **Set the time zone** to where the organisation works, so the backup and update times in the crontab are local times, for example `sudo timedatectl set-timezone Asia/Kuala_Lumpur`.

Then continue with "Linux VM (Ubuntu 26.04 LTS)" below. Once Docker works, a Hyper-V checkpoint of the clean VM (with Kainow not yet installed) is a quick way back if an install goes wrong: `Checkpoint-VM -Name kainow -SnapshotName 'Ubuntu 26.04 + Docker ready'`.

### Linux VM (Ubuntu 26.04 LTS)

1. **Docker Engine and the Compose plugin**, from Docker's own package repository (Ubuntu's `docker.io` package has no Compose plugin of the right version). On a VM where Docker was installed some other way, remove it first: `for pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do sudo apt-get remove -y $pkg; done`. Then:

   ```
   sudo apt-get update
   sudo apt-get install -y ca-certificates curl git cron
   sudo install -m 0755 -d /etc/apt/keyrings
   sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
   sudo chmod a+r /etc/apt/keyrings/docker.asc
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
   sudo apt-get update
   sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   sudo systemctl enable --now docker cron
   ```

   **If `apt-get` times out** on a country mirror (an address such as `xx.archive.ubuntu.com`), switch to the main Ubuntu archive and run the lines again from the first `sudo apt-get update`:

   ```
   sudo sed -i 's|http://[a-z][a-z]\.archive\.ubuntu\.com|http://archive.ubuntu.com|g' /etc/apt/sources.list.d/ubuntu.sources
   ```

   Check that `sudo systemctl status docker` shows `active (running)`. If it says the unit does not exist, the `docker-ce` install line did not run: run it again.

2. **Let your own account use Docker**, so that you and your crontab run `docker compose` without `sudo`. Membership of the `docker` group is root-equivalent on this VM: give it only to the people who administer Kainow.

   ```
   sudo usermod -aG docker "$USER"
   ```

   Sign out and back in (close the SSH session and connect again), then check. The first prints `Docker Compose version v` and a number (v5 or later); the second prints `Hello from Docker!`:

   ```
   docker compose version
   docker run --rm hello-world
   ```

3. **The folder and the log file.** Kainow lives in `/opt/kainow` in this guide (the crontab lines use that path). Make it, owned by you, and make the log file the crontab lines write to, also owned by you (a crontab runs as you, and cannot write a new file in `/var/log`):

   ```
   sudo mkdir -p /opt/kainow && sudo chown "$(id -u):$(id -g)" /opt/kainow
   sudo touch /var/log/kainow-ops.log && sudo chown "$(id -u):$(id -g)" /var/log/kainow-ops.log
   ```

Nothing needs opening in the VM's firewall for Kainow: its port is bound to `127.0.0.1`, and an HTTPS address through Cloudflare Tunnel needs no inbound port either. Then continue with "Install".

### Windows VM (WSL 2 with Docker Engine inside Ubuntu)

WSL 2 is itself a small virtual machine, so a Windows **VM** must be allowed to run one inside it (nested virtualisation). Without it, `wsl --install` fails with error `0x80370102`.

1. **Allow nested virtualisation**, on the Hyper-V host (not inside the VM), in PowerShell as administrator. The VM must be off. Replace `<name>` with the VM's name in Hyper-V Manager:

   ```
   Stop-VM -Name <name>
   Set-VMProcessor -VMName <name> -ExposeVirtualizationExtensions $true
   Set-VMMemory -VMName <name> -DynamicMemoryEnabled $false
   Start-VM -Name <name>
   ```

   On a cloud provider, choose a VM size the provider lists as supporting nested virtualisation, and turn it on as the provider describes.

2. **Install WSL 2 and Ubuntu 26.04**, inside the Windows VM, in PowerShell as administrator:

   ```
   wsl --install -d Ubuntu-26.04
   ```

   Restart Windows when asked. Ubuntu then opens (or start it with `wsl -d Ubuntu-26.04`) and asks for a new Linux user name and password; these are for Ubuntu only. Check in PowerShell that it is WSL 2: `wsl -l -v` must list `Ubuntu-26.04` with `VERSION` `2`.

3. **Turn on systemd** (so Docker and cron start by themselves) and let Linux file owners work on Windows drives (needed for a backup folder on a Windows disk). In Ubuntu, open the file with `sudo nano /etc/wsl.conf` and make sure it holds these lines, keeping any others already there (for example a `[user]` section):

   ```
   [boot]
   systemd=true

   [automount]
   options = "metadata"
   ```

   Save, then in PowerShell run `wsl --shutdown`, and open Ubuntu again with `wsl -d Ubuntu-26.04`. In Ubuntu, `systemctl is-system-running` must print `running` or `degraded` (not `offline`).

4. **Docker Engine inside Ubuntu, the Kainow folder and the log file**: in the Ubuntu shell, do steps 1 to 3 of "Linux VM" above, exactly as written. To sign out and back in after step 2, type `exit`, run `wsl --terminate Ubuntu-26.04` in PowerShell, and open Ubuntu again.

   **Keep Kainow inside Ubuntu's own file system** (`/opt/kainow`), never under `/mnt/c`: Windows drives seen from Ubuntu are slow for the database build, and their file owners are not what the updater checks.

5. **How much of the VM WSL may use.** WSL takes up to half of Windows' memory by default. To set it, in PowerShell run `notepad "$env:USERPROFILE\.wslconfig"` and write (with the numbers for your VM, leaving Windows about 2 GB):

   ```
   [wsl2]
   memory=6GB
   processors=4
   ```

   Then `wsl --shutdown` and open Ubuntu again.

6. **Keep Ubuntu running without anyone signed in.** WSL stops a distribution when no Windows program is using it, and with it Docker, the crontab and Kainow. A scheduled task that starts at boot and keeps one idle process running in Ubuntu prevents that. In PowerShell as administrator, signed in as the Windows user who installed Ubuntu:

   ```
   $action = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\wsl.exe" -Argument "-d Ubuntu-26.04 --exec sleep infinity"
   $trigger = New-ScheduledTaskTrigger -AtStartup
   $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U
   $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
   Register-ScheduledTask -TaskName "Kainow WSL" -Action $action -Trigger $trigger -Principal $principal -Settings $settings
   ```

   No password is stored: `S4U` runs the task as you without one. To check, restart the VM and do not sign in for ten minutes; then sign in and open the Operations page in Kainow (once installed): storage readings must be listed for those ten minutes. If they are missing, WSL did not start without a signed-in user on this Windows version: change the trigger to `New-ScheduledTaskTrigger -AtLogOn`, re-register the task, and leave the account signed in (from Remote Desktop, disconnect rather than sign out).

7. **Reaching Kainow from Windows.** Compose publishes Kainow on `127.0.0.1:3000` inside Ubuntu. WSL forwards Windows' own `localhost` to Ubuntu, so the browser in the Windows VM opens `http://localhost:3000`. Other computers cannot reach it, as on Linux: give Kainow an HTTPS address for that. If `http://localhost:3000` does not answer from Windows while `curl -sI http://127.0.0.1:3000/health` answers in Ubuntu, check that `.wslconfig` does not say `localhostForwarding=false`; on Windows 11 22H2 or later you can instead add `networkingMode=mirrored` under `[wsl2]` and run `wsl --shutdown`.

8. **Backups.** The backup folder must be on another disk than the database, which lives inside WSL's virtual disk on `C:`. Add a second disk to the Windows VM (for example `D:`) and use a folder on it seen from Ubuntu, such as `/mnt/d/kainow-backups`, in "Backups", step 1 (the `chown` there works because of the `metadata` option in step 3). Every other step in "Backups" and "Updates", the crontab included, is done in the Ubuntu shell as on Linux.

Then continue with "Install", in the Ubuntu shell. Windows Update restarts the VM from time to time: the scheduled task starts Ubuntu again, Docker starts Kainow's containers again by itself, and cron resumes.

### Docker Desktop instead (an alternative)

Docker Desktop on Windows (with its WSL 2 engine) or on a Mac runs Kainow too, and is the easiest way to try it on a desk. It is not a release check for v0.1, and the updater's settings in "Updates" are written for Linux. **Licence:** Docker Desktop is free for personal use, education, non-commercial open-source projects and small businesses; an organisation with more than 250 employees **or** more than USD 10 million in annual revenue needs a paid Docker subscription to use it. Docker Engine, as above, has no such condition. On a Windows VM, Docker Desktop needs nested virtualisation as well (step 1 above). Its published ports reach Windows' `localhost` directly, and the PowerShell lines in this guide ("Windows" above, and "Windows test computer" under "Backups") apply.

### Creating the key files without Node.js

Two steps later in this guide create a key file with `npm` in the `app` folder: the backup key ("Backups", step 2) and the protected key ("Protected key", step 1). On a VM without Node.js, run the same commands in Kainow's own image instead, after the first `docker compose up -d --build`, in the Kainow folder. The `secrets` folder must belong to uid 1000, the user inside the containers:

```
mkdir -p secrets && sudo chown 1000:1000 secrets
docker compose run --rm --no-deps -v "$PWD/secrets:/out" migrate node dist/ops/backup-key-cli.js --create /out/kainow-backup.key
docker compose run --rm --no-deps -v "$PWD/secrets:/out" migrate node dist/quarantine/protected-key-cli.js --create /out/kainow-protected.key
```

(The `migrate` service is used only for its image; the command runs instead of the migration.) Each prints only the path inside the container (`/out/...`, which is `secrets/...` in the Kainow folder) and a short key id, never the key, and refuses to overwrite a file. Keep the recovery copies as those sections say.

## What you need

- Docker Engine with the Compose plugin (see "Where to install"), or Docker Desktop, version 24 or later.
- About 2 GB of free disk space for the first build.
- An OpenAI or Anthropic API key for each project that will use AI, if you want AI to run. Keys are entered per project in Kainow itself, never in `.env` (see "Set up AI" below). Without one everything else works and AI requests end with a clear message, sending and costing nothing.
- A way to send email, if you want sign-in codes emailed. To try Kainow alone, codes can be printed in the server log instead.

## Install

**Before you start, open `PREFLIGHT.md`**, the pre-flight checklist. It lists, in order, what must be ready before you install, what to fill in and check on install day, what must be done within 14 days (backups), and what is needed before go-live, each pointing back to the section of this guide that says how.

### Get the code at a signed release

A real installation runs a **release**: a tag `vX.Y.Z` signed with the Product Owner's release key (decision D119; how releases are made: `docs/operations/releasing.md`). The updater (see "Updates") installs only signed releases, and refuses a folder that is not at one (`not_on_release`).

Releases are published at `https://github.com/NgohCH/sawitclean/releases`. The first is the test release **`v0.1.0`**. Before it, release candidates (`v0.1.0-rc.1`, `v0.1.0-rc.2`, …) are published there as GitHub pre-releases for testing: an installation made from a release candidate is a test installation and may need reinstalling. From `v0.1.0` on, every later version upgrades your database in place, through the updater, without a reinstall (decision D154).

On the server (on a Windows VM, in the Ubuntu shell), in the folder prepared in "Where to install":

1. Clone the product repository and check out the release (replace `v0.1.0` with the newest release on the releases page):

   ```
   git clone https://github.com/NgohCH/sawitclean.git /opt/kainow
   cd /opt/kainow
   git -c advice.detachedHead=false checkout --detach v0.1.0
   ```

   The commands below say `vX.Y.Z` for the release you checked out.

2. Compare the key in `release/release-signers` with the release key published here and on the release's GitHub page. **Release key:** `kainow-release namespaces="git" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOQ8dX2yKnfunPvK8tMIsjQKV2L5EyP7jKAvxshrMleQ`, fingerprint `SHA256:h5VwbIvGyRnUGGUmYoeLquBd02mqT2eH0ITMD7kymHc` (ED25519; `ssh-keygen -lf` on the key prints it). If they differ, stop: do not install. Then make the installation's own trusted copy, which is kept outside git and which the updater checks every release against:

   ```
   cp release/release-signers release-signers
   ```

3. Verify the tag against it. The output must say `Good "git" signature for kainow-release`:

   ```
   git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=release-signers verify-tag vX.Y.Z
   ```

Then continue with step 1 below. **An installation made before the first release** keeps working. To let the updater take it over, put it on a release tag once, from the Kainow folder, with `origin` set to the release repository (see "Updates", "Where updates come from"): `git fetch --tags origin` and `git -c advice.detachedHead=false checkout --detach vX.Y.Z` (as in step 1, so that `release/release-signers` is the release's own file), then steps 2 and 3 above, then `docker compose up -d --build`. Move any change you made to `compose.yaml` into `compose.override.yaml` first (see "Local changes" below), because the checkout needs a clean folder.

1. **Make your settings file.** In this folder (the one with `compose.yaml`):

   ```
   cp .env.example .env
   ```

   (In Windows PowerShell, `cp` works too. `Copy-Item .env.example .env` is the same thing.)

   Open `.env` (in PowerShell, `notepad .env`) and fill in:
   - `POSTGRES_PASSWORD`: letters and digits only. On Mac or Linux: `openssl rand -hex 24`. In Windows PowerShell, which usually has no `openssl`:

     ```
     $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') })
     ```
   - `KAINOW_APP_DB_PASSWORD`: the password of `kainow_app`, the limited database account that api and worker log in with (see "The database accounts" below). It must be letters and digits only, at least 24 characters, and different from `POSTGRES_PASSWORD`. Make it the same way as `POSTGRES_PASSWORD`.
   - `AUTH_SECRET`: at least 32 characters. On Mac or Linux: `openssl rand -base64 48`. In Windows PowerShell:

     ```
     $b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
     ```
     Choose it once and keep it: changing it later stops later wording changes of a parent project's shared items from reaching the copies already in its sub-projects (dates still reach them). Before go-live a step to re-key those copies is needed if it was ever changed (D144).
   - Email (sign-in codes and reminders): either the four Microsoft 365 variables (see "Microsoft 365 email" below), or `SMTP_URL` and `SMTP_FROM`, or, for a trial on your own computer only, uncomment both `NODE_ENV=development` and `LOG_SIGN_IN_CODES=true` to read codes from the log. Kainow refuses to start with `LOG_SIGN_IN_CODES` when `NODE_ENV=production` (the default), whatever `APP_URL` says, and in any mode when `APP_URL` is not this computer (`localhost` or `127.0.0.1`): anyone who can read the log could otherwise sign in as anyone. Before real use, set up email and remove both lines.
   - No AI key goes in `.env`. The worker does not read `OPENAI_API_KEY` or any provider key from its environment. AI keys are entered later, per project, in Kainow itself (see "Set up AI" below), and are stored encrypted with the protected key.
   - On a server that will take updates, the four updater lines `KAINOW_INSTALL_DIR`, `KAINOW_UID`, `KAINOW_GID` and `DOCKER_GID` (see "Updates"). Nothing else needs them. Leave `KAINOW_RELEASE_REPO` and `KAINOW_RELEASE_API` unset.

2. **Build and start.**

   ```
   docker compose up -d --build
   ```

   The first build downloads images and packages and takes a few minutes. The database migrates itself at every start.

3. **Invite the first Enterprise Administrator.** This emails a one-time setup link (with `LOG_SIGN_IN_CODES=true` it is written to `docker compose logs api`). It works only while the installation has no Administrator, and closes for good once that person signs in. Running it again before then replaces the earlier link.

   ```
   docker compose run --rm api node dist/users/setup-invite-cli.js you@example.org "Your Name"
   ```

   For a demonstration only, `docker compose run --rm api node dist/users/seed-demo-cli.js` instead sets up a made-up "Example Organisation" (example.com) with the Administrator admin@example.com, on an empty database.

4. **Save the starting AI spend settings** (1 USD = MYR 4.10, MYR 20 a month, no daily cap, projects not yet allowed to set limits or manage connections, 3 attempts, 120 seconds, 2 requests at once). This saves no model and no key, so AI still does not run: finish "Set up AI" below (approve a model in **Settings** › **AI**, **Approved models**, then add a connection and limits in each project). If settings are already saved, the command changes nothing, so running it again is safe; change them later in **Settings** › **AI**, **Spending limits**, with a reason. Until settings are saved every AI request is refused:

   ```
   docker compose run --rm api node dist/spend/apply-mvp-settings-cli.js
   ```

5. **Open the setup link** (or `http://localhost:3000`) and sign in with the email you used. If you set `LOG_SIGN_IN_CODES=true`, read the code with:

   ```
   docker compose logs api --tail 20
   ```

   A new code is made at most once a minute. If you ask again sooner, the screen looks the same but no new code is made, so use the latest code in the log.

6. **Set up your organisation.** Until this is done Kainow is closed to everything else and shows its own name and logo. On the **Set up your organisation** screen:
   - Give the organisation's name.
   - Add at least one email domain (for example `example.com`). Only addresses at these domains can be invited, and a domain alone admits nobody.
   - Add at least one department. Every project belongs to one.
   - Optionally add a wide logo and a square logo (PNG or JPEG, up to 512 KB each).
   - Choose **Finish setup**. The organisation's name and logos then appear in the page header, on the sign-in page and in emails. They can be changed later under **Settings** › **Organisation**.

7. **Create the first project:**
   - On the **Projects** page (in the side menu), choose **New project**, and choose its **Type of project** (the stages it starts with). It starts as a Draft.
   - On the project's **People** tab, invite a Project Manager and an Owner or Sponsor. The Project Manager then invites the Members. Each invitation is emailed (or, with `LOG_SIGN_IN_CODES=true`, written to `docker compose logs api`) as a link that expires after seven days.

   Invitation links use `APP_URL` from `.env`, which defaults to `http://localhost:3000`. If other people reach this computer by another address, set `APP_URL` to it and run `docker compose up -d`.

   After the first project, anyone with an account can create projects and becomes their Project Manager.

### Local changes: `compose.override.yaml`

**Never edit `compose.yaml`.** An update replaces it, and the updater refuses a folder whose tracked files were changed (`local_changes`). Put every local change in `compose.override.yaml` in the same folder instead: Docker Compose reads it on its own, it is not tracked by git (`.gitignore`), and the updater checks every new release against it before anything stops. `compose.override.example.yaml` holds the usual changes (the protected key on `api`, `worker` and `ops`, and the backup key on `ops`):

```
cp compose.override.example.yaml compose.override.yaml
```

Keep only the parts you need: a mount whose key file does not exist yet makes Docker create an empty folder in its place, so remove the backup-key line until the key exists ("Backups", step 2) and the protected-key lines until that key exists ("Protected key"). For another port, set `KAINOW_PORT` in `.env` rather than changing `ports` (the notice page after a failed update follows it too). Check the result with `docker compose config -q`, which prints nothing when the files are valid. (Do not run `docker compose config` without `-q` where others can see the screen or a log: it prints the settings from `.env`, passwords included.)

## Check that it works

1. Sign in as the administrator. Until AI is set up (see "Set up AI" below) the top bar (the person menu on a narrow screen) says that AI spending is not set up; after the organisation limits are saved it shows the month's spending against them.
2. Add a department and your domain, create a project, and invite a Project Manager, an Owner and a Member (three addresses at your domain). Open each link from the log, sign in with the code for that address, and accept.
3. As the Project Manager: **Move to Planned**, then **Make Active**. Until everyone has accepted, Kainow says which role is still needed.
4. As the Project Manager, on the **Notes** tab, add notes: paste any meeting notes, or upload one of `tests/extraction/inputs/synthetic/*.md`.
5. Choose "Find decisions and actions". The run should go from waiting to ready in under a minute.
6. Sign in as the Owner, choose Review, **Authorise** one proposal (for an action: pick the accountable person and the due date) and reject another. The highlighted passage should change colour, and the authorised item is linked to its record: a task to its own page, anything else to its row on the project's **Work** tab. The spend figure should rise by a few sen. (The Project Manager and Members can read the proposals but cannot authorise them.)
7. If a request ends "AI is not set up for this project" or says there is no eligible connection, finish "Set up AI" below: an approved model, the organisation limits, and in the project a connection with its key and limits. If a connection says "Waiting for the protected key", create and mount the protected key (see "Protected key") and restart `api` and `worker`.

8. Optional, as the Administrator: under **Settings** › **Administrators**, disable the Member's account. The project now says "A member is On Hold — investigation needed" and the Project Manager gets an email (or a line in `docker compose logs api`). Enable the account again, then as the Project Manager or Owner record a finding on the People tab and choose **Restore**.

9. Optional, as the Administrator: under **Settings** › **Approvals** you can raise the number of Owners or Sponsors who must approve a change from 1 to 2 or 3, and choose whether projects may set their own number. Nothing new needs installing for changes, closing or the deadline review; the update applies its two new migrations (0017, 0018) when you run `docker compose up -d --build`.

10. Optional, as the Project Manager: on the project's page choose **Duplicate project**. Nothing is created until **Create project** at the end of that page; the copy is a Draft with you as its only member. **My profile** in the person menu shows your details and roles, and where you choose colours and the style of the tabs.

Notes added before projects existed (before 8 November 2026) stay in the database but are not shown.

The walkthrough changes (sub-project 11a.1) add migrations 0040 and 0041: new empty columns and one unique rule, applied when you run `docker compose up -d --build`. They need no new setting, key or service. "Due soon" counts can change after the update (up to seven working days ahead by each project's calendar).

Cross-project search adds migration 0019, which creates the `pg_trgm` extension. That needs the CREATE privilege on the database; under the provided Compose setup the database user already has it. The migration also builds its search indexes while it runs, which can take a while on a large existing database, so expect `docker compose up -d --build` to wait for it.

## The database accounts

Kainow uses two PostgreSQL accounts (D170). This is a deployment requirement: do not run api or worker as the first account.

| Account | Used by | What it may do | Its password |
| --- | --- | --- | --- |
| `kainow`, the bootstrap superuser | `db` (which sets PostgreSQL up), `migrate`, `ops` and `updater` | Everything. It owns Kainow's tables, changes the schema, takes and restores backups, makes the restore drill's own account and database, and recovers a failed update. | `POSTGRES_PASSWORD` |
| `kainow_app`, the application account | `api` and `worker` | Read, add, change and remove rows. It owns no table, is not a superuser, and cannot create tables or schemas, so it cannot switch off the append-only rules. Those rules let a row change only while a reported credential is being cleaned, which is itself recorded, and never let a row be removed. On the audit trail it can only add and read entries, with no exception. It owns only the job queue's own schema, `pgboss`. | `KAINOW_APP_DB_PASSWORD` |

**Why.** Anyone who holds the superuser's password controls the whole database, audit trail included: a superuser or a table's owner can switch off the triggers that keep the trail append-only. api is the part of Kainow that faces the network, so it never receives `POSTGRES_PASSWORD`. If api or worker were taken over, the attacker would hold only `kainow_app`, which cannot rewrite or erase history.

**How it is set up.** `migrate` runs at every start, as the superuser. After the migrations it creates `kainow_app` if it is missing, sets its password from `KAINOW_APP_DB_PASSWORD`, and gives it its rights on every table, including tables a new release adds. There is nothing to run by hand. To change the password, change `KAINOW_APP_DB_PASSWORD` in `.env` and run `docker compose up -d`.

**Requirements for the server operator:**

1. Set `KAINOW_APP_DB_PASSWORD` in `.env`. Compose refuses to start api, worker or migrate without it.
2. Keep `POSTGRES_PASSWORD` only in `.env` on this server, readable only by the account that runs Docker (`chmod 600 .env`). Never put it in `compose.override.yaml` for api or worker, or set their `DATABASE_URL` to the `kainow` account.
3. Do not publish the `db` service's port. The provided `compose.yaml` gives `db` no `ports:`, so only the other containers reach it. If you must reach PostgreSQL from the server itself, use `docker compose exec db psql -U kainow -d kainow`.
4. Do not grant `kainow_app` more rights, make it a superuser, or make it the owner of any table. `migrate` puts its rights back at the next start, but a superuser flag or a table it owns would stay.
5. Treat anyone who can run `docker` on this server, or read `.env`, as holding the superuser. That includes the updater (see "Updates").

**How to check.** The go-live checklist does not close until api is connected as a limited account. If it shows "Run api and worker on their own limited database account" under "Also needed before the checklist closes", api is connected as a superuser or as a table owner. You can also check by hand:

```
docker compose exec -T db psql -U kainow -d kainow -Atc "SELECT rolname, rolsuper FROM pg_roles WHERE rolname IN ('kainow', 'kainow_app')"
docker compose exec -T db psql -U kainow -d kainow -Atc "SELECT DISTINCT usename FROM pg_stat_activity WHERE datname = 'kainow' AND backend_type = 'client backend'"
```

The first should show `kainow|t` and `kainow_app|f`. While api and worker run, the second should list `kainow_app`. It shows `kainow` only while `migrate`, `ops`, `updater` or your own `psql` session is connected.

**Installations from before D170.** Add `KAINOW_APP_DB_PASSWORD` to `.env` before you install the release that brings it. The updater refuses that release until you do, and the Operations page names the missing setting. When updating by hand, `docker compose` stops with "Set KAINOW_APP_DB_PASSWORD in the .env file". After you add the line, the next start sets the account up and hands the job queue's schema over to it.

## Giving Kainow an HTTPS address

Out of the box only the VM itself reaches Kainow, at `http://localhost:3000`. For other people to use it, put HTTPS in front of it, with an address such as `https://kainow.example.org` (use your own). Two ways are documented; choose one.

- **Caddy**, a web server in the Compose stack that gets and renews a certificate by itself. It needs the VM reachable from the internet (or your network) on ports 80 and 443. See "HTTPS with the proxy profile" later in this guide.
- **Cloudflare Tunnel**, below. It opens **no inbound port** on the VM: a small program, `cloudflared`, connects out to Cloudflare, and Cloudflare serves the HTTPS address. This suits a VM behind a firewall or NAT, such as a Windows VM on a desk PC.

**What Cloudflare sees.** Cloudflare ends the HTTPS connection at its own servers and passes the traffic on through the tunnel, so it can read everything that passes: sign-in codes, notes, proposals and records. Decide whether your organisation accepts that before choosing it; Caddy keeps the certificate on your own VM.

### Cloudflare Tunnel

You need a Cloudflare account with your domain (here `example.org`) on Cloudflare's DNS. **Status: written from Cloudflare's documentation; not yet run against a real Kainow installation.**

1. **Create the tunnel.** In the Cloudflare dashboard open **Zero Trust**, **Networks**, **Tunnels**, choose **Create a tunnel**, type **Cloudflared**, and name it (for example `kainow`). The next page shows install commands that contain the tunnel's **token**, the long value after `--token` or `install`. Copy only the token. It is a secret: anyone who has it can run your tunnel. Do not run the commands shown there.
2. **Give it the address.** On the tunnel's **Public Hostname** tab, add the hostname (`kainow` on `example.org`), with service type **HTTP** and URL **`localhost:3000`** (your `KAINOW_PORT`, if you changed it).
3. **Put the token and the address in `.env`**, which is never committed:

   ```
   CLOUDFLARE_TUNNEL_TOKEN=<the token>
   APP_URL=https://kainow.example.org
   TRUST_PROXY=1
   ```

   `APP_URL` makes invitation links and the Microsoft and Google redirect addresses use the HTTPS address. `TRUST_PROXY=1` tells Kainow that one proxy (Cloudflare) sits in front of it, so the sign-in limits count each person's own address rather than Cloudflare's.
4. **Run `cloudflared` as a Compose service.** Add it to `compose.override.yaml` (never to `compose.yaml`; see "Local changes"), beside what is already there. Replace `<version>` with the newest version number on `cloudflared`'s GitHub releases page (`https://github.com/cloudflare/cloudflared/releases`), not `latest`, so the program changes only when you change it:

   ```
   services:
     cloudflared:
       image: cloudflare/cloudflared:<version>
       command: ["tunnel", "--no-autoupdate", "run"]
       environment:
         TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN:?Set CLOUDFLARE_TUNNEL_TOKEN in .env}
       network_mode: host
       restart: unless-stopped
       read_only: true
       cap_drop: [ALL]
       security_opt: ["no-new-privileges:true"]
   ```

   `network_mode: host` lets it reach `localhost:3000` on the VM, which is whatever answers on Kainow's port: Kainow itself, or the notice page while an update has failed (see "After a failed update"). Check the files with `docker compose config -q` (it prints nothing when they are valid), then start everything:

   ```
   docker compose up -d
   ```

   The tunnel's status in the Cloudflare dashboard turns **Healthy**, and `https://kainow.example.org` opens Kainow's sign-in page. `docker compose logs cloudflared --tail 20` shows the connections it made (it does not print the token).

**`cloudflared` on the VM itself instead.** You can install `cloudflared` as a system service on the Linux VM (or, on a Windows VM, on Windows, where WSL's forwarding makes `localhost:3000` reach Kainow) using the install command the dashboard shows in step 1, and skip step 4. Keep steps 2 and 3. Then `cloudflared` is updated with the VM's own packages, apart from Kainow.

**Also:**

- Add a limit for sign-in requests at Cloudflare too (**Security**, **WAF**, **Rate limiting rules**, on the paths starting `/api/auth/`): Kainow's own limits are per `api` process and held in memory (see "What this does and does not protect").
- If you later remove the tunnel, set `APP_URL` back and remove `TRUST_PROXY` as well: with `TRUST_PROXY=1` and no proxy in front, a client can send its own `X-Forwarded-For` header, pick any address, and get round the sign-in limits. The opposite mistake, removing `TRUST_PROXY` while the tunnel stays, makes every sign-in request appear to come from one address, so everyone shares one limit.

## Everyday use

| To | Run |
| --- | --- |
| See what is running | `docker compose ps` |
| Read the logs | `docker compose logs -f api worker` |
| Stop (keeps your data) | `docker compose stop` |
| Start again | `docker compose up -d` |
| Approve updates on the Operations page | an Enterprise Administrator, in Kainow (see "Updates"); the updater installs them |
| Change a setting in `.env` | edit it, then `docker compose up -d` |
| Change the Compose setup | edit `compose.override.yaml` (never `compose.yaml`), then `docker compose up -d` |

**How many people at once?** A repeatable load test for 200 registered people with 10 at once, and its latest result, is in `docs/operations/load-test.md`. Run it only on a test installation, never on the live one: it refuses any database that is not its own seeded test organisation.

## Backups

Kainow takes its own backups: a complete copy of the database, encrypted with a backup key, written to a folder you choose that is apart from the running installation. Each run is recorded in Kainow, and a missing or failed backup is never shown as healthy. The server's scheduler (cron) starts the backups; Kainow has no button for them. The commands run in one-shot containers of the `ops` service in `compose.yaml`, which `docker compose up` never starts.

**Real installations run on a Linux server.** The steps below are written for Linux with the Compose plugin. A Windows test computer is covered at the end of this section. **Status: written on 21 November 2026 against the code and its automated tests. These steps have not yet been run end to end on a Linux server, and the low-space protection has not yet been verified on one (see "Disk space and protective read-only mode").**

### 1. Choose the backup folder

Pick a folder that is not on the database's disk: a mounted network share or a second disk. It may be offline at times; a backup then fails visibly (below) and Kainow warns. If the folder is on the database's disk after all, a backup stops with `no_space` before it takes the database disk below the safe floor plus 2 GB, so it never pushes Kainow into protective read-only mode. **Use one backup folder per installation**: never point a test installation and the live one at the same folder, because each would expire the other's backup copies. Set it in `.env`, then give the Kainow container user (uid 1000) ownership of it:

```
KAINOW_BACKUP_DIR=/srv/kainow-backups
```

```
sudo mkdir -p /srv/kainow-backups && sudo chown 1000:1000 /srv/kainow-backups
```

If `KAINOW_BACKUP_DIR` is not set, or the folder does not exist, only the `ops` commands fail (Docker reports that the bind source path does not exist). Every other `docker compose` command works as before, and Kainow never creates the folder for you. The Operations page shows the folder as written in `.env`, never the path inside the container.

### 2. Create the backup key and keep its recovery copy

The backup key is a 32-byte file kept outside the database, the backups and the protected key. From the `app` folder (after `npm run build`), create it next to `compose.yaml`:

```
mkdir -p ../secrets
npm run backup-key -- --create ../secrets/kainow-backup.key
```

It refuses to overwrite an existing file and prints only the path and a short key id, never the key. If you created it as a user other than uid 1000, make it readable by the container: `sudo chown 1000 ../secrets/kainow-backup.key`.

Then mount it into `ops` through `compose.override.yaml` (see "Local changes: `compose.override.yaml`"; never edit `compose.yaml`): keep the backup-key line under `ops` in `volumes`, `./secrets/kainow-backup.key:/run/secrets/kainow-backup.key:ro`, as `compose.override.example.yaml` has it. The key is mounted into `ops` only, never into `api` or `worker`. If the protected key is in use (the protected source area, AI keys or quarantined originals), keep **both** protected-key lines under `ops` as well: in `environment`, `KAINOW_PROTECTED_KEY_FILE: /run/secrets/kainow-protected.key`, and in `volumes`, `./secrets/kainow-protected.key:/run/secrets/kainow-protected.key:ro`. With only the mount, `ops` does not know where the key is: the drill reports sealed values as Not tested and `restore` thinks the key is missing.

**Once the protected source area is in use, the protected key is required in `ops`.** The source area is in use as soon as one is approved on **Settings › Storage** (or files are stored in one). Every backup then also copies the source files: it downloads them through the storage connection, whose client secret is sealed with the protected key, so without the key in `ops` a backup fails with `protected_key_missing`. For the same reason `ops` then needs outbound HTTPS access to Microsoft Graph and its sign-in service, as `worker` has: the provided Compose network allows it; if the server's firewall limits outbound traffic, allow it for `ops` too.

**Keep a recovery copy of the backup key apart from the backups and apart from the protected key's copy**: with the recovery custodian, for example, on a locked USB drive or in a password manager's secure files. A backup without its key is useless, and the key alone gives nothing. Never email the key or put it in the repository. Losing the key means every backup made with it can never be read.

### 3. Make the first backup by hand

With Kainow running (`docker compose up -d`):

```
docker compose --profile ops run --rm ops node dist/ops/backup-cli.js --kind manual
```

The first run builds the `ops` image, which takes a few minutes. It prints `run <id> succeeded`, or `run <id> failed <code>` with a fixed explanation. Exit code 0 means succeeded, 1 refused or failed, 2 wrong usage, 3 another backup, restore drill or restore holds the backup lock, so nothing was done (run it again once that one has finished; the updater's pre-update backup waits and retries on this code by itself, every minute for up to 30 minutes). Output never contains a key, a secret, file content or a database password.

### 4. Schedule it

Put these three lines in the server's crontab (`crontab -e`), exactly as given. `/opt/kainow` is a placeholder: use the folder that holds `compose.yaml`. Times are the server's time. Kainow does not need to know the backup time; it judges freshness against the 24-hour target alone. The log file `/var/log/kainow-ops.log` must already exist and belong to you ("Where to install", "Linux VM", step 3): otherwise each line fails before its command starts.

```
# Daily backup at 02:00 server time
0 2 * * *   cd /opt/kainow && docker compose --profile ops run --rm ops node dist/ops/backup-cli.js --kind daily >> /var/log/kainow-ops.log 2>&1
# Storage check every five minutes
*/5 * * * * cd /opt/kainow && docker compose --profile ops run --rm ops node dist/ops/storage-check-cli.js >> /var/log/kainow-ops.log 2>&1
# Monthly restore drill (recommended), 03:30 on the 1st
30 3 1 * *  cd /opt/kainow && docker compose --profile ops run --rm ops node dist/ops/restore-drill-cli.js >> /var/log/kainow-ops.log 2>&1
```

Each line sends everything to `/var/log/kainow-ops.log`, so cron itself mails nothing: **watch that log**, and rely on Kainow's own notices, which email every Enterprise Administrator when a run fails or no backup is younger than 24 hours. If you also want cron to mail someone, put `MAILTO=you@example.org` above the lines and drop `2>&1` from each (so only error output is mailed; the server needs a working mail command, and Docker may print progress lines to the error output). The log is a routine diagnostic: rotate it, for example with a `logrotate` entry `/var/log/kainow-ops.log { daily rotate 30 compress missingok notifempty }`.

The three commands, with their other options:

| Command | Runs | Options |
| --- | --- | --- |
| `backup-cli.js` | A backup, then expiry of old backup copies | `--kind daily\|manual\|pre_update` (`manual` when omitted); `--new-key` (see "Changing the backup key") |
| `storage-check-cli.js` | One storage reading for the database disk, the backup disk and (once in use) the source area | none |
| `restore-drill-cli.js` | A restore drill (below) | `--set <name>\|latest`, `--keep`, `--sample <n>`, `--drop <kainow_drill_name>` |

Failures say which of these happened, never a raw error: `folder_missing` (the folder is not mounted), `folder_not_writable` (check the `chown` above), `key_missing`, `key_invalid` (the key file is not exactly 32 bytes), `key_changed`, `no_space` (the backup folder's disk is full, or the folder is on the database disk and free space there fell to the safe floor plus 2 GB), `dump_failed` (also when the database copy is still running after 6 hours: it is stopped then), `verify_failed` (the files written did not read back correctly), `protected_key_missing` (the source area is in use and no protected key is mounted in `ops`), `database_unreachable`, `interrupted` (set by Kainow when a run is still unfinished after 6 hours). A restore drill whose restore is still running after 6 hours is stopped and fails with `drill_database_failed`.

**Source files that cannot be copied do not fail the backup.** When some source files cannot be downloaded from the source area (changed since Kainow stored them, access refused, or the provider unreachable), the database part is still dumped, read back and checked, so the run **succeeds without those files** (degraded): the set is kept, it can be restored and drilled, and it counts for the 24-hour target. The output and the Operations page say "Succeeded without n source files" and name them by stored-file id, every Enterprise Administrator gets one urgent notice for that run, and the next backup tries them again. A source file that is simply gone from the library is not counted here: Kainow flags it Missing (the Administrators and storage Administrators get a notice), saying "n source files already flagged in storage were not copied". To clear the others: if the provider was unreachable or refused access, check the storage connection on **Settings › Storage**; if a file was changed in the library, put the original back (from the library's version history, or with `restore-source-files` after it is flagged), or have a storage Administrator remove the changed file so it is flagged Missing.

### 5. See the status in Kainow

Enterprise Administrators open **Operations** in the side menu, or **Settings** › **Operations** (`#/admin/operations`). It shows the last successful backup, the last attempt, whether the 24-hour target is met (Healthy, Last backup failed, Target exceeded, or No backup yet), the retention, the folder and the key id of the latest backup, the last 30 runs ("Backup size (encrypted)" is the size of the encrypted dump), the restore drills and the storage readings. A warning shows on every Administrator page until a fresh backup succeeds, and when a run fails or no backup is younger than 24 hours every Enterprise Administrator gets one urgent notice, by email and in Kainow, per episode.

**A new installation has 14 days for its first backup** (D171). The 14 days start when the organisation is registered (**Set up your organisation**). For the first 10 days nothing warns: the Operations page shows "No backup yet" as a warning, with the date the first backup is due and the days left. From day 10, each Enterprise Administrator gets one reminder a day, by email and in Kainow (not urgent), with the date and the days left. From day 14, if no backup has succeeded, it is the urgent notice above and the warning band, until one does. A disk that has never been read is not shown in the warning band during the 14 days either. Once the first backup has succeeded, the 24-hour target applies as above. The 14 days do not relax the update rule. Existing work continues. Updates are refused until a successful backup younger than 24 hours exists: Kainow will not approve one, and the `migrate` step will not change an existing database without a successful pre-update backup from the last 6 hours and an approval (see "Updates" and "Updating by hand").

Retention is set on that page by an Enterprise Administrator, with a reason: 30 days by default, 7 to 365. After each successful backup the same command removes backup copies older than that, except the newest successful backup and the newest pre-update backup, which are always kept. It never removes live data or history, and it never runs after a failed backup.

### 6. The restore drill: what it proves

A backup you have never restored is a guess. The drill restores a backup into a temporary database on the same server (never touching the live one), then checks that:

- every file decrypts and matches its recorded checksum;
- every table's row count matches the count recorded when the backup was taken;
- every protected source file's checksum matches (once the source area is in use);
- the protected key still opens one sealed value of each kind present (AI connection keys, quarantined originals, the storage connection's secret and the Microsoft or Google sign-in secret; a kind with none is "Not tested"; a kind present with no protected key mounted fails);
- the restore took under 4 hours.

It then removes the temporary database and records the result in Kainow. A full drill that passed completes go-live step 9, **Configure daily encrypted backups and complete a test restore**, which Kainow ticks for you. It asks for a new drill ("Drill again") when the backup key changes, when the backup folder changes, and when the source area comes into use after the last drill; the step is unticked until a new drill passes. A sampled drill (`--sample <n>`) is a quick check and does not count. Run one by hand before go-live:

```
docker compose --profile ops run --rm ops node dist/ops/restore-drill-cli.js
```

The drill needs free space on the database disk for its temporary database: about the live database's size × 1.2, plus the safe floor, plus 2 GB, and it stops and drops its database if space falls too low. It restores, counts and opens sealed values as a database role made for that drill alone (named like its temporary database, `kainow_drill_…`): not a superuser, unable to create databases or roles, owner of the temporary database only and with no rights on the live one, so a tampered backup set cannot act as the live database's user. The role is removed with the temporary database (also by `--drop`). Under the provided Compose setup the database user can create it; if yours cannot (it lacks `CREATEROLE`), the drill still runs as that user and says so in its output and in its Restore check. It refuses to run while protective mode is on. `--keep` leaves the temporary database for inspection; drop it with `--drop <name>`. A drill that is refused before it starts records nothing in Kainow (the log has the reason).

**What the drill does not prove.** It does not start Kainow on the restored copy, test email or AI connections, or cover files filed outside Kainow (see below). Its monthly timing on a small database says little about a large one: watch the duration it records.

### 7. Changing the backup key

A backup run refuses with `key_changed` when the key differs from the last successful backup's. To change deliberately, run once with `--new-key`: earlier backups can then be read only with the earlier key, so keep both recovery copies until those backups have expired. Kainow records the change and asks for a new drill.

Source files are kept once per backup key in the backup folder (`kainow/files/<key id>/`), shared by every backup made with that key. After a key change the next backup copies every source file again into the new key's folder; the earlier key's folder is left as it is, so earlier backups still drill and restore their source files with the earlier key. Expect the backup folder to hold both copies until the last backup made with the earlier key has expired; Kainow then removes the earlier key's folder.

### Database memory

`compose.yaml` gives PostgreSQL memory settings that fit a VM of 4 GB or more, shared with the api and worker: `shared_buffers` 256 MB, `effective_cache_size` 1 GB, `work_mem` 8 MB, `maintenance_work_mem` 64 MB and 128 MB of shared memory for parallel queries. That is ample for an organisation of a few hundred people: the database of 200 people with a month of work is under 100 MB, and in the load test PostgreSQL used at most 340 MB at six times the expected pace (`docs/performance/2026-12-review.md`). PostgreSQL's own defaults assume 128 MB.

For a larger VM or a much larger organisation, set them in `.env` and run `docker compose up -d`, which restarts the database. Suggested values:

| VM memory | `KAINOW_PG_SHARED_BUFFERS` | `KAINOW_PG_EFFECTIVE_CACHE_SIZE` | `KAINOW_PG_WORK_MEM` | `KAINOW_PG_MAINTENANCE_WORK_MEM` | `KAINOW_PG_SHM_SIZE` |
|---|---|---|---|---|---|
| 2 GB (a trial only) | 128MB | 512MB | 4MB | 32MB | 64mb |
| 4 GB (the defaults) | 256MB | 1GB | 8MB | 64MB | 128mb |
| 8 GB | 1GB | 4GB | 16MB | 256MB | 256mb |
| 16 GB or more | a quarter of the memory | half of the memory | 16MB | 512MB | 256mb |

For example, on an 8 GB VM:

```
KAINOW_PG_SHARED_BUFFERS=1GB
KAINOW_PG_EFFECTIVE_CACHE_SIZE=4GB
KAINOW_PG_WORK_MEM=16MB
KAINOW_PG_MAINTENANCE_WORK_MEM=256MB
KAINOW_PG_SHM_SIZE=256mb
```

**An installation made before this change** that never set these in `.env` gets the new, smaller values at its next start. To keep the earlier ones (2 GB, 4 GB, 16 MB, 256 MB and 256 MB of shared memory), put them in `.env` before updating. Raise `work_mem` only with care: each sort in each query may use that much. Check the values in use with `docker compose exec db psql -U kainow -d kainow -c "SHOW shared_buffers"`.

## Disk space and protective read-only mode

`storage-check` records free space for the database disk and the backup disk every five minutes (the `worker` also reads the database disk itself every five minutes, through the same read-only volume mount as `ops`, so protective mode does not depend on the crontab alone), and, once the source area is in use, its size and the provider's quota as the Storage page shows them ("Unavailable" when the provider reports none). An Enterprise Administrator sets, with a reason, the warning level (default 80%, 50 to 95), the critical level (default 90%, above the warning level, up to 99) and the safe floor (default 5 GB free on the database disk, 1 to 1,000 GB). Reaching a level sends one urgent notice per episode, and no reading for 30 minutes shows as a warning.

When free space on the database disk falls below the safe floor, Kainow enters **protective read-only mode** at once: people can still sign in and read everything, every change is refused with "Kainow is read-only for now to protect your data. Nothing you have saved is affected.", background work waits with its queue kept, and backups still run. Nothing is ever deleted to free space. The mode never ends by itself: after you free space, an Enterprise Administrator chooses **Resume normal use** on the Operations page, with a reason, and Kainow accepts it only when a reading from the last 10 minutes shows free space at least 2 GB above the floor and the health checks pass. The 2 GB margin keeps a disk that hovers at the floor from switching the mode on and off at every check. **The safe floor has not yet been verified on a real disk**: the check is in `docs/operations/verify-low-space.md` and needs a Linux VM. Until it has been run, treat 5 GB as a proposal, and leave plenty of headroom on the database disk.

The safe floor must stay below the database disk's free space: a change to a floor at or above the free space in the latest reading (from the last 30 minutes) is refused, because it would make Kainow read-only at once.

**Read-only and Resume keeps failing because the floor is too high.** If the floor was set at or above the free space the disk can ever reach (for example before a reading existed), Resume never passes, and the setting cannot be changed in Kainow while the mode is on. Lower the floor on the server, in the installation's project folder. Replace `admin@example.org` with an Enterprise Administrator's sign-in address (recorded as the person who made the change) and `5` with the new floor in GB, below the free space shown on the Operations page:

```
docker compose exec -T db psql -U kainow -d kainow -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  admin uuid;
  prev jsonb;
BEGIN
  SELECT id INTO STRICT admin FROM users WHERE lower(email) = lower('admin@example.org') AND role = 'enterprise_administrator';
  SELECT jsonb_build_object('backupRetentionDays', backup_retention_days, 'storageWarningPct', storage_warning_pct,
                            'storageCriticalPct', storage_critical_pct, 'safeFloorGb', safe_floor_gb,
                            'diagnosticRetentionDays', diagnostic_retention_days)
    INTO STRICT prev FROM operations_settings;
  UPDATE operations_settings SET safe_floor_gb = 5;
  INSERT INTO operations_settings_changes (id, actor_id, at, reason, previous, next)
  VALUES (gen_random_uuid(), admin, now(), 'Safe floor lowered on the server: it was above the free space, so Kainow could not resume',
          prev, prev || jsonb_build_object('safeFloorGb', 5));
END $$;
SQL
```

It changes the floor and writes the change, with its reason, to the settings history in one step; if the address is not an Enterprise Administrator's, nothing changes. Wait for the next storage check (up to five minutes), then choose **Resume normal use**.

Routine diagnostics retention (default 30 days, 7 to 365, set on the same page) covers the storage readings. The job-queue archive is not governed by it: the job queue removes its own archive after a fixed 7 days. The backup log `/var/log/kainow-ops.log` is the server's own file, which Kainow never rotates: rotate it with `logrotate` (see "Schedule it"). Container logs are rotated by Docker: three files of 10 MB per service.

### Monitoring: is Kainow's background work running?

The `worker` records a heartbeat every minute. The Operations page's **Health** box shows, and every Enterprise Administrator gets one urgent notice (in Kainow and by email) when one of these starts, and again only after it has cleared and come back:

| Sign | Needs attention when |
| --- | --- |
| Background worker | no heartbeat for over 5 minutes (none at all 10 minutes after the organisation was registered) |
| Emails waiting to be sent | the oldest unsent email has waited over 30 minutes |
| Emails that may not have been sent | any in the last 24 hours (uncertain: check before sending again) |
| Failed storage calls to Microsoft 365 | 10 or more in the last 24 hours |
| Removals of folder access not confirmed | any still unconfirmed 15 minutes after they were last tried |
| Background jobs waiting | the oldest queued job has been due for over 30 minutes |

A stopped worker cannot report itself, so `api` checks these every minute (and the worker checks them too, for when `api` is down). While the worker is stopped the email of that notice waits with the other emails; the notice in Kainow and the Health box show at once. The public `/health` (used by the container health check) still says only whether the database answers; the detail above is at `/admin/health`, for signed-in Enterprise Administrators only. Nothing here needs a setting.

### What a backup does not cover

- Files filed outside Kainow (external project deliverables) need the organisation's own backup. The database keeps their references.
- Anything saved after the last backup (up to 24 hours at the default schedule).
- The protected key and the backup key: keep their recovery copies (above and "Protected key").
- The `.env` file: keep your own copy of your settings, apart from the backups.

### Windows test computer

Real installations run on Linux. A Windows VM set up as in "Where to install" (WSL 2 with Docker Engine inside Ubuntu) is Linux for this purpose: use the steps above, crontab included, in the Ubuntu shell. This subsection is for Docker Desktop. On a Windows test computer with Docker Desktop, the matching Task Scheduler action for the daily backup is one line (change `C:\kainow` to your Kainow folder, and set `KAINOW_BACKUP_DIR` in `.env` to a folder path such as `C:/kainow-backups`):

```
schtasks /Create /SC DAILY /ST 02:00 /TN "Kainow backup" /TR "cmd /c cd /d C:\kainow && docker compose --profile ops run --rm ops node dist/ops/backup-cli.js --kind daily >> C:\kainow\kainow-ops.log 2>&1"
```

The other two use the same command with `storage-check-cli.js` and `/SC MINUTE /MO 5`, and with `restore-drill-cli.js` and `/SC MONTHLY /D 1 /ST 03:30`. The log redirection here is run by `cmd` and writes text only.

**Line endings and files.** In Windows PowerShell 5.1 do **not** use `>` or `>>` for any command that writes a file you need to keep intact: PowerShell rewrites the output as text and corrupts a binary file such as a dump. Let the container or the database write the file, and copy it out.

A plain, unencrypted dump of the database, for a one-off test copy only (it is not a Kainow backup: it is not recorded, not encrypted and not checked). On Mac or Linux:

```
docker compose exec -T db pg_dump -U kainow -Fc kainow > kainow-backup-$(date +%F).dump
```

In Windows PowerShell:

```
docker compose exec -T db sh -c "pg_dump -U kainow -Fc kainow -f /tmp/kainow.dump"
docker compose cp db:/tmp/kainow.dump "kainow-backup-$(Get-Date -Format yyyy-MM-dd).dump"
docker compose exec -T db rm /tmp/kainow.dump
```

A plain dump holds everything (notes, original files, proposals, decisions, the audit trail, AI spend records) in the clear: keep it somewhere safe, other than this computer.

## Restore from a backup

For a real disaster: the server or the database is lost and you need Kainow back from the backup folder. A restore goes into a **new, empty installation only**; it never overwrites a database, and a failed live database is replaced by a new installation. You need the backup folder, the backup key's recovery copy and (if AI keys, quarantined originals or the source area were in use) the protected key's recovery copy. Try the steps on a spare machine before you need them.

1. **Start the new installation's settings.** Make a new Compose project as in "Going live" (steps 1 and 2: stop the old installation, name a new project in `.env`). In `.env` set `KAINOW_BACKUP_DIR` to the backup folder. Put the recovery copies of the backup key (and the protected key) in `secrets/`, and mount them under `ops` in `compose.override.yaml` (copy `compose.override.example.yaml`, see "Local changes"): `./secrets/kainow-backup.key:/run/secrets/kainow-backup.key:ro`, and `./secrets/kainow-protected.key:/run/secrets/kainow-protected.key:ro`. For the protected key, also keep the `environment` line `KAINOW_PROTECTED_KEY_FILE: /run/secrets/kainow-protected.key` under `ops`; without it `restore` reports that no protected key is mounted.
2. **Start only the database:**

   ```
   docker compose up -d db
   ```

3. **Run the restore.** Use `latest`, or the name of one folder under `kainow/sets/`; the reason is recorded:

   ```
   docker compose --profile ops run --rm ops node dist/ops/restore-cli.js --set latest --reason "Server lost; restoring from backup"
   ```

   It refuses unless the database is empty. Before it restores, it checks the backup as the drill does (key, checksums, that the backup is not from a newer Kainow, enough free space), restores in one transaction, compares the row counts, and then puts Kainow into protective read-only mode with the backup's time recorded. It prints what happened, which you must read: **Kainow was restored from the backup taken at the time shown. Everything after that time is lost, including access changes: check each project's People and grants, and **Settings** › **Administrators**, before resuming. Queued emails and jobs were not sent.**
4. **Start Kainow:**

   ```
   docker compose up -d --build
   ```

   The worker starts with nothing to replay. If the backup is from an older version of Kainow, `migrate` brings it up to the current version only once you approve it: it stops with a message naming the level (for example `0052_monitoring`). The restored database counts as backed up (it is still read-only, so the backup set it came from holds exactly what it holds); add `KAINOW_APPROVE_UPDATE=<that level>` to `.env`, run `docker compose up -d` again, then remove the line.
5. **Install the crontab, then sign in and resume.** On a new server, first put the crontab lines from "Backups" (step 4, "Schedule it") in place: Resume needs a storage check from the last 10 minutes, and nothing runs one until the crontab does. Wait for the first check (up to five minutes). Everyone is signed out (sessions and unused sign-in codes are gone, and setup and recovery links are expired). An Enterprise Administrator signs in (sign-in works in protective mode), reviews People, grants and Administrators, and chooses **Resume normal use** on the Operations page, with a reason. Every Enterprise Administrator has an urgent notice about the restore.

**What the restore does not repeat.** Emails that were queued show "Not sent — restored from backup" in the delivery history. An email that was being sent when the backup was taken shows as uncertain, marked as a possible duplicate: the old installation very probably sent it, so resend it only if you know it was not. Notices still waiting for their email (a daily email, someone away) stay in Kainow but are not emailed, and the day's scheduled digest is not sent on the day of the restore: the old installation may have sent them after the backup. Queued AI, analysis, extraction and storage work ends with "Not run — restored from backup", and AI spend reserved for it stays counted as uncertain. An output that was being filed shows "Filing failed — Not run — restored from backup" (use Try again); source files that were waiting to be stored are stored by Kainow's daily storage task after you resume. Quarantine cleaning waits until you resume, then runs. Nothing else is sent or filed again on its own: decide what to repeat once you have resumed.

**Protected key.** Without the protected key's recovery copy, sealed AI keys, the storage secret and the Microsoft or Google sign-in secrets cannot be opened: the restore prints a reminder, and Kainow shows the same warning. Mount it and restart `api` and `worker`.

**Source files.** Files in the managed source area stay where they are; the restore does not touch them. If that area was lost as well (the library deleted, or files removed from it), approve the source area to use on **Settings › Storage** (the same one once it is back, or a new one), then, with Kainow started and the protected key mounted in `ops`, run:

```
docker compose --profile ops run --rm ops node dist/ops/restore-source-files-cli.js
```

It looks up every stored source file at its recorded place. Each one that is missing there is put back from the backup folder (`kainow/files/`) into the approved source area, in its project, source and version folder; its content is checked against the SHA-256 Kainow recorded, and its reference is updated (the old place is kept in the file's move history). Files the backup folder does not hold (stored after the last backup, or never copied) are listed by stored-file id: their working text is still in Kainow, but their original must come from elsewhere. Exit code 0 means every missing file was put back (or none was missing), 1 that some were not, or that the command was refused. You can run it again; it only acts on files still missing. It works while Kainow is read-only after the restore.

**If the restore is interrupted or fails** once it has started (power loss, a full disk, a message beginning "The restore ... " or "Row counts differ"), the target database may be half-restored and **must not be used**. Do not start Kainow on it. Drop it and recreate it empty, then run step 3 again:

```
docker compose exec -T db psql -U kainow -d postgres -c "DROP DATABASE kainow WITH (FORCE)" -c "CREATE DATABASE kainow OWNER kainow"
```

**Run this only in the new installation's own project folder** (check `docker compose ls` and `COMPOSE_PROJECT_NAME` in `.env` first): it deletes the whole database of that project, and a wrong folder would destroy a live installation. (If the project's database name or user differ in `compose.yaml`, use those.) This is the only supported repair: the restore itself refuses a database that already holds tables.

## Updates

An Enterprise Administrator approves each release in Kainow, and the **updater** installs it at the approved time (decisions D119–D123). Nothing is installed without an approval, an approval covers one release only, and only a release signed with the release key is installed. **Status: written on 23 November 2026 against the code and its automated tests. A real update has not yet been run end to end on a Linux server.**

**What the updater can do.** The updater is a one-shot container (the Compose service `updater`, profile `updater`) that the server's cron starts every five minutes; it does its work and exits, and `docker compose up` never starts it. **It holds the Docker socket, which is root-equivalent control of this server**: anything that controls Docker can take over the machine. That is why it is never left running, has no ports, holds no keys and no email settings, and acts only on an update an Enterprise Administrator approved, for the exact release and commit approved, after checking the release's signature against this installation's own `release-signers` file. It runs as the owner of the Kainow folder, which it sees at the same path as on the server. If you do not want any container to have that power, do not schedule it (see "Turning the updater off") and update by hand.

**Where updates come from.** Kainow looks for new releases on `NgohCH/sawitclean`, and the updater fetches them from the folder's git remote `origin`. So `origin` must be `https://github.com/NgohCH/sawitclean.git`; check with `git remote get-url origin` in the Kainow folder. An installation cloned from the older repository changes it once, before its next update:

```
git remote set-url origin https://github.com/NgohCH/sawitclean.git
```

### 1. Fill in the updater's settings

The updater needs four lines in `.env`; nothing else uses them. In the Kainow folder (the one with `compose.yaml`), on the server, this prints them (it prints no secret):

```
echo "KAINOW_INSTALL_DIR=$(pwd -P)"
echo "KAINOW_UID=$(stat -c %u .)"
echo "KAINOW_GID=$(stat -c %g .)"
echo "DOCKER_GID=$(stat -c %g /var/run/docker.sock)"
```

- `KAINOW_INSTALL_DIR`: the folder's absolute path. The updater sees the folder at this same path, so the `docker compose` commands it runs resolve the same files, project name and `.env` as yours.
- `KAINOW_UID` and `KAINOW_GID`: the user and group that own the folder (if you own it, `id -u` and `id -g` give the same). The updater runs git and Docker as this user, so it never leaves files in the folder that you cannot change.
- `DOCKER_GID`: the group that owns the Docker socket, which lets the updater use Docker.

Add the four printed lines to `.env`. While any is unset, only `updater` runs fail; every other command works as before. Also check that the installation's trusted `release-signers` file is in the folder ("Install", "Get the code at a signed release") and that the folder is at a release tag: the updater refuses otherwise (`not_on_release`).

Try one tick by hand. The first run builds the `updater` image, which takes a few minutes; with nothing approved it does nothing and exits with code 0:

```
docker compose --profile updater run --rm updater node dist/updater/updater-cli.js tick
```

### 2. Schedule it

Add this line to the same crontab as the backup lines ("Backups", step 4), exactly as given. `/opt/kainow` is a placeholder: use the folder that holds `compose.yaml`, the same path as `KAINOW_INSTALL_DIR`.

```
# Updater: checks for an approved update every five minutes, two minutes after the storage check
2-59/5 * * * * cd /opt/kainow && docker compose --profile updater run --rm updater node dist/updater/updater-cli.js tick >> /var/log/kainow-ops.log 2>&1
```

`2-59/5` runs at 2, 7, 12 … minutes past the hour, so the updater and the storage check (at 0, 5, 10 …) never start together: each starts a short-lived container of about 100 MB, and on a small VM two at once is a needless peak (docs/performance/2026-12-review.md, finding 8). A crontab that still has `*/5` for the updater works as before; change it when convenient.

Each tick does at most one thing (prepare an approved update, start a due one, or nothing) and records that it ran. A tick that finds another still running exits at once. Exit code 0 means done (including nothing to do), 1 a step failed or the database could not be reached, 2 wrong usage or a setting missing.

**Being told when an update fails.** After a failed update the updater sends no email (it holds no email settings). It writes a line ending `See INSTALL.md, 'After a failed update'.` to the log, and repeats it once a day until `recover` has run. With the line above, cron mails nothing: watch the log. To have that line mailed to you, put `MAILTO=you@example.org` above the crontab lines (the server needs a working mail command) and use this form of the line instead, which still writes everything to the log but prints, and so mails, only that line:

```
2-59/5 * * * * cd /opt/kainow && docker compose --profile updater run --rm updater node dist/updater/updater-cli.js tick 2>&1 | tee -a /var/log/kainow-ops.log | grep -F -e "After a failed update" -e "could not reach the database"
```

The second pattern also mails a tick that could not reach the database (`The updater could not reach the database.`): the database itself cannot record or tell anyone about that tick.

Once a tick on a release tag has been recorded in the last 24 hours, Kainow ticks go-live step 14, **Schedule the updater** (`updates`). It unticks it again when no tick has been recorded for 24 hours.

### 3. How an update goes

1. **A new release.** Kainow checks the product's GitHub repository for newer release tags once a day; an Enterprise Administrator can also choose **Check now** on the Operations page (at most once a minute). A newer release sends one notice to every Enterprise Administrator, by email and in Kainow. Checking downloads and installs nothing.
2. **Approval.** On the Operations page, **Updates**, an Enterprise Administrator chooses **Approve update** for that release, with a start time (at least 15 minutes and at most 30 days ahead, in UTC+8), the expected length (5 to 240 minutes, 30 by default) and a reason. It is refused while another update is open, while Kainow is read-only, for a release not newer than the running one, while a failed update still needs recovery, and while no successful backup is younger than 24 hours ("Updates are refused until a backup succeeds. See Backups above."). It can be cancelled or moved, with a reason, until it starts.
3. **Warning.** Every Active person is emailed when the update is approved (and when it is moved or cancelled), and again 24 hours before it starts if it was approved more than 24 hours ahead. Everyone sees a banner with the time and the expected length until it starts.
4. **Preparing**, at the first tick after approval, while Kainow keeps running: the folder must be clean and at the running release; the disk holding it must have at least 4 GB free above the safe floor; the release is fetched and its signature, tag name, commit and version checked; the new release is checked against your `.env` and `compose.override.yaml` (`docker compose config -q`), the database service must be unchanged, every `kainow-` image of the new release must carry its own version (so building it can never overwrite the running version's images), and the new images are built beside the running ones. Preparing may take up to 60 minutes. Any failure here ends the update with nothing changed; the Enterprise Administrators are told, and everyone who was warned is emailed that the update is cancelled.
5. **Installing**, at the first tick at or after the start time: Kainow goes read-only ("Kainow is being updated. You can read; changes are paused until the update finishes."), takes a `pre_update` backup (waiting, every minute for up to 30 minutes, if another backup holds the lock), stops `api` and `worker`, switches the folder to the new release, migrates the database, starts the new version and checks its health within 10 minutes. Only when every check passes does it end the read-only mode and record the update as succeeded. People are cut off from the moment `api` stops until the new version is healthy. The switch also records the release as a local tag (`vX.Y.Z`, the signed tag object that was verified), so the folder is on a release tag for the next update.

   If the updater could not start the update within an hour of its start time (the server was off, or the cron line is missing), the update is not installed: it ends as failed before installing with `window_missed`, nothing is changed, the Enterprise Administrators are told, and everyone who was warned is emailed that it is cancelled. Kainow's worker ends such an update by itself too (its regular sweep), so it does not wait for the updater. To install the release, approve it again for a new time.
6. **If it fails before the migration starts**, Kainow goes back to the previous version and normal use by itself, and the Enterprise Administrators are told why. **If the migration or anything after it fails**, Kainow stays stopped behind a notice page and waits for you: see "After a failed update".

Every step, and why an update stopped, is shown on the Operations page, as fixed text and never raw command output (that goes to the log only, with the database password masked). The two refusals you can fix on the server: `local_changes` (a tracked file in the folder was changed: move the change into `compose.override.yaml` or `.env` and undo it with `git checkout -- <file>`) and `not_on_release` (the folder is not at the running release's tag: see "Install", "An installation made before the first release").

### If the release key was lost or replaced

Normally the key changes through releases: a release signed with the old key adds the new one, and the updater copies the release's `release/release-signers` over the trusted file only after that release verified against it. If the Product Owner lost the key, or this installation fell behind a rotation, releases signed with the new key are refused (`signature_invalid`) until you replace the trusted `release-signers` file by hand. In the Kainow folder, with `vX.Y.Z` the first release signed with the new key:

1. Take the new file from that release, without checking it out:

   ```
   git fetch --tags origin
   git show vX.Y.Z:release/release-signers > release-signers.tmp
   ```

2. Show its keys' fingerprints and compare each with the key published in this guide ("Install", "Get the code at a signed release", as the guide reads in that release) **and** on that release's GitHub page. Both must match; if either differs, stop and delete `release-signers.tmp`:

   ```
   grep -v '^#' release-signers.tmp | awk '{print $3, $4}' | ssh-keygen -lf -
   ```

3. Keep a copy of the old file outside the folder, then replace it:

   ```
   cp release-signers ~/release-signers.old
   mv release-signers.tmp release-signers
   ```

4. Verify the release against the new file. The output must say `Good "git" signature for kainow-release`; if it does not, put the old file back (`cp ~/release-signers.old release-signers`):

   ```
   git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=release-signers verify-tag vX.Y.Z
   ```

The Operations page shows the new key's fingerprint after the next updater tick. An update already refused for the signature must be approved again.

### Turning the updater off

Remove its crontab line. Nothing else ever starts the updater, so it then has no access to anything. An approved update is then never installed: cancel it on the Operations page. Go-live step 14 unticks itself after 24 hours.

### Updating by hand

Without the updater, follow the same steps yourself, in the Kainow folder, at a time you have announced. Replace `vX.Y.Z` with the release, and keep the previous tag's name (`git describe --tags --exact-match`) in case you need to go back:

```
git fetch --tags origin
git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=release-signers verify-tag vX.Y.Z
docker compose stop api worker
docker compose --profile ops run --rm ops node dist/ops/backup-cli.js --kind pre_update
git -c advice.detachedHead=false checkout --detach vX.Y.Z
cp release/release-signers release-signers
docker compose --profile ops --profile updater build
docker compose run --rm migrate
```

**The update gate.** On an existing database `migrate` applies new migrations only when (1) a `pre_update` backup succeeded in the last 6 hours, taken of the database as it is now (the backup above), and (2) you approve this exact update in `.env`. Without them it changes nothing, prints what is missing with the exact commands, records the refusal in the audit trail and exits with an error, so `api` and `worker` do not start. The `docker compose run --rm migrate` line above shows the level it needs, for example:

```
Missing: the approval. Add this line to .env: KAINOW_APPROVE_UPDATE=0052_monitoring
```

Add that line to `.env` (the level is the newest migration of the new release), then:

```
docker compose up -d
```

Once Kainow is up, **remove the `KAINOW_APPROVE_UPDATE` line from `.env`**: each update needs its own approval, and a stale one never matches the next level. A first installation (an empty database) is migrated without any of this, and a start with nothing new to migrate needs nothing. The updater's own install (see "How an update goes") needs no `.env` line: `migrate` accepts it because the update is installing, its pre-update backup is recorded and its migration step has started.

Stop if `verify-tag` does not say `Good "git" signature for kainow-release`, or if the backup does not print `succeeded`: start the previous version again with `docker compose up -d`. If the release has a file `release/requirements.json` (`git show vX.Y.Z:release/requirements.json`), follow its note first. Stopping `api` before the backup means nothing can be saved after it. `docker compose up -d` runs `migrate` before `api` starts; if `migrate` fails while applying a migration (not a gate refusal, which changes nothing), **do not start the previous version on that database**: the database must go back to the backup you just took. In this order: `docker compose stop api worker`; check out the previous tag again (`git -c advice.detachedHead=false checkout --detach <previous tag>`, and put its `release/release-signers` back as `release-signers`), so the restore runs on the previous version's images; keep the failed database under another name and create an empty `kainow` (as `recover` does: `docker compose exec -T db psql -U kainow -d postgres -c "ALTER DATABASE kainow RENAME TO kainow_failed_YYYYMMDD_manual" -c "CREATE DATABASE kainow"`); then restore the set the pre-update backup printed into that empty database, as in "Restore from a backup" step 3, and start Kainow with `docker compose up -d`.

## After a failed update

When the database migration of an update, or anything after it, fails, Kainow stays stopped. Nothing is restored automatically (D123).

**What people see.** Kainow's address shows one fixed page (served by the `notice` service, status 503): "Kainow is unavailable after a failed update. Nothing you saved before the update started has been lost. Please contact your Administrator." The folder is already back at the previous release; the database is as the failed migration left it.

**What the server operator sees.** In `/var/log/kainow-ops.log` (and by mail, if you set that up in "Updates", step 2), repeated once a day:

```
The update to vX.Y.Z failed after the database migration started. Kainow is stopped and shows a notice page. Run: docker compose --profile updater run --rm updater node dist/updater/updater-cli.js recover. See INSTALL.md, 'After a failed update'.
```

(If instead the update failed before the migration but going back to the previous version did not pass its health checks, the line says so; recovery is the same command, without a restore.)

**Before you run it**, check that the database service is running (`docker compose ps db`), that the backup folder is reachable, and that the backup key (and the protected key, if used) are still mounted in `ops` by `compose.override.yaml`: the restore needs them. It also needs free space on the database disk for the restored copy beside the kept failed one.

**Run the recovery command** in the Kainow folder:

```
docker compose --profile updater run --rm updater node dist/updater/updater-cli.js recover
```

It shows what it will do and asks you to type `yes` (`recover --yes` skips the question). After a failed migration it:

1. stops the notice page and Kainow;
2. **keeps the failed database** under the name `kainow_failed_<YYYYMMDD>_<first 8 characters of the update id>` and creates an empty `kainow` database (nothing is dropped);
3. checks that the folder is at the previous release;
4. restores the update's own pre-update backup with the previous version (the same restore as in "Restore from a backup");
5. records the update as recovered and gives every Enterprise Administrator an urgent notice, by email and in Kainow;
6. starts Kainow on the previous version, waits for its health checks, and prints the restore's message and then `Kainow is back on vA.B.C. Review and choose Resume on the Operations page.`

**Nothing saved is lost**: from just before the pre-update backup started, Kainow refused every change, so the backup holds everything people saved. The restore has the side effects of any restore: Kainow starts read-only, everyone is signed out, and emails and jobs that were queued are not sent ("Not sent — restored from backup", "Not run — restored from backup"; see "What the restore does not repeat"). An Enterprise Administrator signs in, checks, and chooses **Resume normal use** on the Operations page, with a reason.

When no migration ran, `recover` skips the rename and the restore: it starts the previous version, waits for its health checks, ends the update's read-only mode and prints `Kainow is back on vA.B.C.`

**If `recover` stops with a message**, it changes nothing further, and the message says what to do; you can run it again, and it carries on from where it stopped (for example from the restore, once the failed database is already set aside). The common ones: "An updater tick is running; try again in a minute."; "The Kainow folder is not at vA.B.C. Check it out (…) and run recover again."; "The restore did not finish …": fix what the restore's messages name (the backup folder, a key, free space), and recreate the empty database first if it says so. **Never drop a `kainow_failed_…` database to make `recover` go on**: it is the failed database, kept for investigation.

**If Kainow is still unhealthy after `recover`** ("Kainow vA.B.C did not start or did not pass its health checks within 10 minutes; the notice page is shown again."):

- If no migration had run, the update is still waiting for recovery: find and fix the cause (below), then run `recover` again.
- After a restore, the update is already recorded as recovered, so `recover` answers that there is nothing to recover. Find the cause with `docker compose ps` and `docker compose logs --tail 200 api worker` (and the free space on the Operations page's last reading or `df -h`). Once it is fixed, stop the notice page and start Kainow; it starts read-only, and an Administrator resumes as above:

  ```
  docker compose --profile updater stop notice
  docker compose up -d
  ```

  If it still does not start, restore into a new installation as in "Restore from a backup", with `--set` naming the pre-update backup set that `recover` printed.

**Removing the kept failed database.** Once the organisation is satisfied that nothing in it is needed, drop it by hand, in the installation's own project folder. List it, then drop it by its exact name; this cannot be undone:

```
docker compose exec -T db psql -U kainow -d postgres -Atc "SELECT datname FROM pg_database WHERE datname LIKE 'kainow_failed_%'"
docker compose exec -T db dropdb -U kainow kainow_failed_YYYYMMDD_xxxxxxxx
```

## Set up AI

AI runs only through a model the Administrator has approved and a connection that belongs to one project. Nothing is sent until all of this is done. Each step is a screen in Kainow; every change asks for a short reason and is kept in the history.

**The protected key is required before any AI key can be saved.** An AI key is stored encrypted with the protected key (see "Protected key" below). Without the key file the form refuses to save a key and the connection shows "Waiting for the protected key".

First setup, in this order:

1. **Approve a model** (as the Administrator: **Settings** › **AI**, **Approved models**). Give the model identifier exactly as the provider names it, its prices in USD per million tokens, the provider's data terms, the kinds of AI work it may do, and whether it may receive restricted sources. OpenAI and Anthropic models are supported. Kainow has no built-in model.
2. **Set the organisation limits and rate** (the same screen): the exchange rate, the monthly limit, and optionally a daily limit and a per-person monthly limit. A blank limit means no allowance, so nothing runs until a limit is set. Also here: attempts per request (1 to 5, default 3), timeout per attempt (30 to 300 seconds, default 120), AI requests at once (1 to 10, default 2), and whether projects may manage their own connections or set their own limits (both off by default).
3. **In each project, add a connection** (the project's **AI** tab, as the Administrator, or as the Project Manager, Owner or Sponsor when you allowed it): choose an approved model, name the connection, and paste that project's own API key into the form. The key is never shown again; to change it, enter a new one. Add a second connection to give the project a fallback. Connections are tried in order, and a refused key takes its connection out of use until you replace the key.
4. **In each project, set its limits** (same tab): a monthly limit, and optionally a daily and a per-person limit. A project with no limits set has no allowance. A project's limits cannot be above the ceiling the Administrator sets.

A request must fit every limit that applies (organisation and project, monthly, daily and per person), and the tightest one wins.

### Trying the AI from your own shell

`npm run probe-ai`, `probe-minutes` and `probe-assist` (in `app/`) send a few real requests to check a model. They read `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` from **your own shell's environment only**, never from the database or `.env`, and never print it. Choose the provider with `--provider openai|anthropic` (OpenAI by default); for Anthropic, name the model id. For example, in a Mac or Linux shell: `ANTHROPIC_API_KEY=... npm run probe-ai -- --provider anthropic <model id>`. A missing key stops the command with "<VARIABLE> is not set". Use a test project's key.

## Protected key

When someone reports a pasted password or key, Kainow removes it from every copy in Kainow and keeps the originals encrypted, apart from the database. The encryption key is a 32-byte file that you create once and keep outside the database and its backups.

1. Create it (on Mac or Linux, or inside the app folder): `npm run protected-key -- --create ./secrets/kainow-protected.key`. It refuses to overwrite an existing file and prints only the file path and a short key id, never the key.
2. Mount it read-only for `api`, `worker` and `ops` and set `KAINOW_PROTECTED_KEY_FILE` to its path inside the container, in `compose.override.yaml` (never in `compose.yaml`): `compose.override.example.yaml` has both lines for each of the three services (see "Local changes"). Then run `docker compose up -d` again.
3. **Keep a recovery copy apart from the database backups** (for example on a locked USB drive or in your password manager's secure files). A backup of the database alone cannot give the originals back, and the key alone gives nothing; losing the key means quarantined originals can never be restored. Never email the key or put it in the repository.

**In production with AI, require the key.** Add `KAINOW_REQUIRE_PROTECTED_KEY=true` to `.env`. Then `api` and `worker` refuse to start when the key file is not set, missing, unreadable or the wrong length, instead of starting without it. `ops` reads the same setting: the restore drill, `restore` and `restore-source-files` refuse to run without the key (exit code 2), and a backup still runs (the database is always copied) but prints a warning. Before go-live, prove the recovery copy works: on a separate, fresh installation, restore the latest database backup, mount the recovery copy of the key, and check that a project's AI connection opens and a quarantined original can be restored.

**Go-live waits for the key.** `api` and `worker` each record, when they start, which protected key they hold (only its short id). The go-live checklist does not close until both hold the same key; until then it lists "Install the protected key on both api and worker" under **Also needed before the checklist closes**. After mounting the key, restart both (`docker compose restart api worker`).

Without the key (and without `KAINOW_REQUIRE_PROTECTED_KEY=true`), nothing breaks: a report still opens its case and hides the item at once, but cleaning waits. The case shows "Waiting for the protected key", and the Administrator organisation view shows the same warning until the file is mounted and the services restart; the worker then cleans the waiting cases in the order they were reported.

**Restart both `api` and `worker` once the key file appears.** Each reads the key only when it starts. Restarting only one leaves the other without it: the Administrator warning reflects the `api` process alone, so it can disappear while the `worker` still cannot clean waiting cases. `docker compose restart api worker` does both.

**Do not log SQL statements with their parameters on the database server.** The reported text travels to the database as bound parameters of the cleaning statements, so statement logging or slow-query logging that includes parameters would write it to the database server's log. Leave `log_statement` at `none` (or `ddl`), and set `log_parameter_max_length = 0` and `log_parameter_max_length_on_error = 0` on the database server.

**What "removed from future backups" means.** Cleaning replaces the stored values, but PostgreSQL keeps the old row versions on disk (dead tuples) and in its write-ahead log until vacuum and log recycling remove them. A logical backup (`pg_dump`, as in "Backups" above) taken after the report is clean. A physical backup (a copy of the database files or of the write-ahead log) taken soon after a report can still hold the old values. If you take physical backups, run `VACUUM` on the affected tables after a report (`docker compose exec -T db psql -U kainow -d kainow -c "VACUUM"` vacuums them all) before the next one.

## Licence and source code

Kainow is licensed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only). The image carries the licence, the copyright notice and the notices of every component it includes, and Kainow serves them to anyone, signed in or not:

- `/LICENSE.txt`, `/NOTICE.txt` and `/THIRD-PARTY-NOTICES.txt` (for example `http://localhost:3000/THIRD-PARTY-NOTICES.txt`). In the image they are `/app/LICENSE`, `/app/NOTICE` and `/app/THIRD-PARTY-NOTICES.txt`; the third-party notices are generated when the image is built, from the production dependencies of the server and the web app and the PDF fonts.
- The **About Kainow** page (`#/about`), linked from the footer of every page and from under the sign-in box, shows the running version, the licence, a link to the source code and links to the three files.

The source code link is the offer of source that AGPL-3.0 section 13 asks of anyone who lets people use Kainow over a network. By default it is the repository the release check reads (`KAINOW_RELEASE_REPO`, normally `NgohCH/sawitclean`) at the tag of the running release, for example `https://github.com/NgohCH/sawitclean/tree/v1.0.2`, or the repository itself for a build that is not a release. **If you change Kainow's code and let others use it, publish your changed source and point the link at it** with `KAINOW_SOURCE_URL` (an `http` or `https` address) in `.env`, for example `KAINOW_SOURCE_URL=https://git.example.test/your-kainow`.

An unchanged installation sets nothing. Kainow refuses to start if `KAINOW_SOURCE_URL` is not a web address.

## Remove everything

`docker compose down` removes the containers and keeps your data. `docker compose down -v` also **deletes the database volume, and with it all your notes, decisions and the audit trail. It cannot be undone.**

## Going live

Going live is done on the installation you already have. Sign in as an Enterprise Administrator and work through **Settings** › **Go-live checklist**. Everything entered before go-live stays: users, projects, tasks and notes are kept. Reminders and notices count from the moment the checklist closes, so nothing created earlier produces a late flood of reminders.

The checklist closes only once every step except the optional ones (Microsoft sign-in, logos, storage) is done: launching the first project does not close it while the second Administrator, recovery, mailbox, test email, calendar or backup step is still open, nor until `api` and `worker` both hold the protected key (see "Protected key"). When it closes, Kainow records that moment as the start of notices.

### Optional: a clean start on a new, empty database

`golive-init` is optional. Use it only when you want nothing from development or testing to come with you, on a new empty database. Under the provided Compose setup the database address is fixed to the `db` service in `compose.yaml`, so the new database comes from a new Compose project with its own database volume.

1. **Stop the old installation**, in this folder, before changing `.env`:

   ```
   docker compose down
   ```

   Do not add `-v`. The old database volume is kept until you delete it by hand (`docker volume ls` lists it).
2. **Name a new Compose project.** Add this line to `.env`:

   ```
   COMPOSE_PROJECT_NAME=kainow-live
   ```

   Compose then uses a new, empty database volume, `kainow-live_kainow-db`.
3. **Build and start the new project:**

   ```
   docker compose up -d --build
   ```

4. **Prepare the database and invite the first Enterprise Administrator.** This applies the migrations, starts notices from now and emails a one-time setup link. It refuses any database that already holds users or projects, or tables of another application, and it never deletes anything:

   ```
   docker compose run --rm api node dist/golive/golive-init-cli.js you@example.org "Your Name"
   ```

   Outside Docker the same command is `npm run golive-init -- you@example.org "Your Name"`.

   If it says the database is ready but the setup email could not be sent, fix the email settings and send a new link with:

   ```
   docker compose run --rm api node dist/users/setup-invite-cli.js you@example.org "Your Name"
   ```

   (Outside Docker: `npm run setup-invite -- you@example.org "Your Name"`.) The setup link expires after 7 days; if it expires before it is used, send a new one the same way.
5. **Save the approved AI spend settings again**, on the new database, as in step 4 of "Install". Until you do, every AI request is refused:

   ```
   docker compose run --rm api node dist/spend/apply-mvp-settings-cli.js
   ```

6. From now on every `docker compose` command in this folder, the backup commands included, acts on the new `kainow-live` project, because `.env` names it. Removing the line from `.env` would point them back at the old installation.
7. Development and test databases and old backup dump files are not carried over. Delete them yourself, by hand, outside Kainow.
8. The first Administrator opens the emailed link and follows the **Go-live checklist** as described above. The notice start `golive-init` sets is replaced by the close time when the checklist closes.

## Recovery custodian

**Two Administrators come first.** The everyday safeguard is a second Enterprise Administrator (step 4 of the Go-live checklist). If one Administrator loses access to their mailbox, the other disables that account under **Settings** › **Administrators**. Always try a second Administrator first. Recovery is only for when **no Administrator can sign in**.

**Record the custodian in Kainow.** The recovery custodian is the person in your organisation who may run the recovery command on the server when every Administrator is locked out. An Administrator records their name and how to reach them under **Settings** › **Organisation**, "Recovery custodian". Step 5 of the Go-live checklist can be marked done only once both are recorded.

**Test it before go-live with a dry run.** The custodian runs the checks without changing anything:

```
docker compose run --rm api node dist/golive/recover-admin-cli.js admin@example.org "Admin Name" --reason "Pre-go-live test" --dry-run
```

Outside Docker: `npm run recover-admin -- admin@example.org "Admin Name" --reason "Pre-go-live test" --dry-run`. While Administrators are active it lists them ("Dry run: these Administrators would be disabled first: ..."), then answers "Would be refused now: an Administrator is active. All other checks passed." and says what `--disable-active-administrators` would do. That is the expected result before go-live. A dry run sends nothing, changes nothing and writes nothing to the audit trail.

**Real recovery, when no Administrator can sign in.** The custodian names the person who will become an Administrator, on one of the organisation's email domains, and gives a reason. Run the dry run first and check the Administrators it lists. If Administrators are still Active in Kainow but none of them can sign in, add `--disable-active-administrators`:

```
docker compose run --rm api node dist/golive/recover-admin-cli.js admin@example.org "Admin Name" --reason "Why recovery is needed" --disable-active-administrators
```

Outside Docker: `npm run recover-admin -- admin@example.org "Admin Name" --reason "Why recovery is needed" --disable-active-administrators`. The name is required when the address has no account in Kainow yet; for an existing account it may be left out, and the account's name is kept.

The command refuses, and changes nothing, when the reason is missing, when Kainow is not set up yet (use `golive-init` or `setup-invite` instead), when an Administrator is still active and `--disable-active-administrators` is not given, when the email is not on an eligible domain, when the link would go to one of the Administrators being disabled, or when a new person has no name. Otherwise, in one step, it disables every still-Active Administrator, lists them, and emails a one-time recovery link that is valid for 7 days. If the email cannot be sent, the link is still recorded; fix the email settings and run the same command again, which replaces the earlier link. (`setup-invite` is only for before the organisation is set up; afterwards it refuses and points here.)

**What happens to the disabled Administrators.** Each is disabled the same way as on the Administrators page: their sessions end, their unused sign-in codes stop working, their current project memberships are placed **On Hold**, and each affected project's Project Manager (or its Owner and Sponsors) is alerted by email. Each disabled Administrator is also emailed that their access was disabled, when, and the reason given; the email never carries the recovery link. Once the new Administrator is in, they can re-enable any of them under **Settings** › **Administrators**; held memberships stay On Hold until the project resolves them.

**What recovery does and does not restore.** If the person already has an account, the same account is used, so their identity and history are kept. Nothing about the account changes until they sign in with the link, except that a disabled account is allowed to sign in. When they sign in, the account becomes an Active Enterprise Administrator. Their project roles, holds and Audit or Oversight access are **not** restored automatically, and recovery does not change them. If the link is replaced by a new run for another address, or has expired by the next run, the account it was for is put back as it was (an account the link created is disabled). If an Administrator is active again by the time the person signs in, the link can no longer be used.

**Every use is recorded.** Each recovery link is in the audit trail with its reason, its recipient, what their account was before and which Administrators were disabled; each disabled Administrator has their own entry; and so is the acceptance at sign-in. Every change to the custodian is recorded too.

## HTTPS with the proxy profile

Kainow's own port stays on 127.0.0.1. To let people on a network reach it, put HTTPS in front. The optional `proxy` profile does this with [Caddy](https://caddyserver.com), which gets and renews a certificate for your domain by itself. It is a starting point, not a network design: the firewall, which networks may reach the server, and external scans still need your infrastructure team's sign-off.

1. Point a DNS name at the server (for example `kainow.example.org`) and allow ports 80 and 443 to reach it (80 is needed for the certificate).
2. In `.env`, set:
   ```
   KAINOW_DOMAIN=kainow.example.org
   APP_URL=https://kainow.example.org
   COOKIE_SECURE=true
   TRUST_PROXY=1
   ```
3. Start it with the rest: `docker compose --profile proxy up -d --build`. From then on, include `--profile proxy` whenever you run `up` by hand. The updater does not stop the proxy; while an update runs, the proxy answers "Kainow is restarting or being updated".

What the proxy does:

- **HTTPS** with an automatic certificate, and HSTS (browsers keep using HTTPS for a year).
- **A sign-in rate limit** of 20 requests a minute per client address on the code request, code check and Microsoft/Google sign-in routes. Over it the answer is 429. Kainow's own limits (below) still apply behind it.
- **The client's address, set by the proxy alone.** Any `X-Forwarded-For`, `Forwarded` or `X-Real-IP` header the client sent is replaced or removed, so with `TRUST_PROXY=1` Kainow sees the real address and a client cannot fake one.
- **No access log**, because invitation links carry their code in the query string (see "Web server logs").

If you already have a reverse proxy or load balancer, use it instead and do the same three things: HTTPS, a sign-in rate limit, and replacing (not appending to) a client-sent `X-Forwarded-For`; set `TRUST_PROXY` to the number of proxies in front.

## What this does and does not protect

- Only this computer can reach Kainow (the port is bound to 127.0.0.1). Do not publish it to a network without putting HTTPS in front (see "HTTPS with the proxy profile"). This Compose file is a single-computer setup, not a production design for staff on a network: that needs HTTPS at a reverse proxy, a firewall, monitoring, backups and a rehearsed restore.
- Sign-in requests are limited per client address (per /64 for IPv6, which one subscriber usually holds whole) and overall (by default, per minute: 10 code requests per address and 120 in all, 30 code checks per address and 300 in all); over the limit the answer is 429. Requests for unknown addresses are recorded in the audit trail at most 20 a minute, with a count of the rest. Behind a reverse proxy set `TRUST_PROXY` to the number of proxies (usually 1) so the limit sees the real client address, and add a matching limit at the proxy itself: the limits in Kainow are per `api` process and held in memory.
- The database has no published port and is reachable only by the other containers.
- The server and worker run as a non-root user, on a read-only filesystem, with no extra Linux capabilities.
- Before real use, appoint a second Enterprise Administrator and record the recovery custodian (see "Recovery custodian"). If every Administrator is locked out, the custodian restores access from the command line with `recover-admin`; this does not restore project roles.
- Backups are real and checked: a daily encrypted copy of the database goes to a folder apart from the installation, every run is recorded in Kainow, and a failed or missing backup is never shown as healthy (see "Backups"). The restore drill proves a backup restores: it decrypts, matches every table's row count, checks the files and the protected key, and times the restore against the 4-hour target. A restore into a new installation is described under "Restore from a backup". Both are only as good as the schedule you set up and the key recovery copies you keep.
- Kainow stops accepting changes before the database disk fills (protective read-only mode, see "Disk space and protective read-only mode"). That safe floor has not yet been verified on a real disk.
- Up to 24 hours of work can be lost in a disaster (the backup interval), and access changes made after the backup are not restored: after a restore, check each project's People and grants, and **Settings** › **Administrators**, before resuming.
- Updates install only a release signed with the release key, only after an Enterprise Administrator approved that exact release, and only after a pre-update backup succeeded (see "Updates"). The updater that installs them has root-equivalent control of the server through the Docker socket; it runs only when cron starts it, and removing its crontab line turns it off. A failed update is never restored silently: the server operator runs `recover` ("After a failed update").

## Microsoft 365 email

Kainow can send all its email, sign-in codes and reminders, as one mailbox in your Microsoft 365 organisation, with no password stored: it signs in as an application. You need a Microsoft 365 administrator for steps 1 to 3. The examples use the placeholder mailbox `kainow@example.org`; use your own.

1. **Register an application.** In the Microsoft Entra admin centre choose **App registrations**, then **New registration**. Give it a name such as "Kainow email" and keep the default single-tenant choice. On its overview page note the **Directory (tenant) ID** and the **Application (client) ID**.
2. **Make a secret and give it permission.** Under **Certificates & secrets** make a **New client secret** and copy its **Value** at once (it is shown only once). Under **API permissions** choose **Add a permission**, **APIs my organization uses**, **Office 365 Exchange Online**, **Application permissions**, and add `SMTP.SendAsApp`. Then choose **Grant admin consent**.
3. **Let the application send as one mailbox.** In Exchange Online PowerShell (replace the placeholders with your application's client ID and its **Object ID** from **Enterprise applications**; this is a different ID from the one on the registration page):

   ```
   New-ServicePrincipal -AppId <client-id> -ServiceId <enterprise-application-object-id>
   Add-MailboxPermission -Identity kainow@example.org -User <enterprise-application-object-id> -AccessRights FullAccess
   ```

   Also make sure SMTP AUTH is allowed for that mailbox (`Set-CASMailbox -Identity kainow@example.org -SmtpClientAuthenticationDisabled $false`). Only this one mailbox can be used as the sender.

   **What `FullAccess` means.** Microsoft requires `FullAccess` on the mailbox for an application that sends through SMTP with its own credentials; there is no narrower "send only" right for this method. `FullAccess` lets the application open and read everything in that mailbox, not only send from it. Kainow only sends, but the grant itself is broader than that. We therefore recommend a **dedicated sender mailbox** used for nothing else (for example a shared mailbox named for Kainow), so the only mail the application could ever read is its own. Do not grant this on a person's mailbox or on a mailbox that receives other mail. The grant covers this one mailbox only; nothing else in your organisation is opened to the application.
4. **Put the four settings in `.env`** (never committed):

   ```
   EMAIL_PROVIDER=m365
   M365_TENANT_ID=<directory-tenant-id>
   M365_CLIENT_ID=<application-client-id>
   M365_CLIENT_SECRET=<secret-value>
   EMAIL_FROM=kainow@example.org
   ```

   Then `docker compose up -d`. If one is missing, Kainow refuses to start and names the missing variable (never its value). Remove `LOG_SIGN_IN_CODES` and `NODE_ENV=development` so codes are emailed, not logged, and Kainow runs in production mode.

**Auto-reply.** Set an automatic reply on the sender mailbox saying that it is not monitored, so people who answer a Kainow email know no one will read it.

If Microsoft rejects the sender's credentials, Kainow does not retry that email and shows the reason in the delivery history; check the secret has not expired and that steps 2 and 3 are done. The client secret is never written to the database, the logs or any screen.

**Sending rate.** Exchange Online accepts at most 30 messages a minute from one mailbox. Kainow sends at most 30 a minute through Microsoft 365 and keeps the rest queued for the next minute, so a large batch (for example the first morning after a long holiday) goes out over a few minutes. If Microsoft still answers that a sending limit or quota is reached, Kainow treats it as temporary and retries on its normal schedule.

## Storage in SharePoint or OneDrive

Kainow keeps every uploaded source file and its text in a protected **source area**, and files approved project outputs, in your own Microsoft 365 SharePoint (or OneDrive). It signs in as an application that can reach only the sites you grant it, one by one. You need a Microsoft 365 administrator for steps 1 to 4 and the protected key (see "Protected key") before step 5. Every name below is a placeholder; use your own.

1. **Register an application.** In the Microsoft Entra admin centre choose **App registrations**, then **New registration**, for example "Kainow storage", single tenant. Note the **Directory (tenant) ID** and the **Application (client) ID**. Under **Certificates & secrets** make a **New client secret** and copy its **Value** at once (it is shown only once). A separate registration from the email one keeps each one's permissions small.
2. **Give it Microsoft Graph application permissions.** Under **API permissions** choose **Add a permission**, **Microsoft Graph**, **Application permissions**, and add `Sites.Selected`. Add `User.ReadBasic.All` as well **only** if you will turn directory lookup on in Kainow (it lets Kainow check that a person is an account in your tenant before sharing a folder with them, and is needed for OneDrive destinations; it reads names and addresses only). Then choose **Grant admin consent**. `Sites.Selected` on its own reaches no site at all until step 3.
3. **Grant the application each site it will use.** For every site that holds a Kainow library, run one of these (the Storage page shows the same commands for each destination). Every Kainow site needs **Full control**: on output sites Kainow shares each output folder with the people who may read it, and on the source-area site it gives the storage Administrators you designate direct access by inviting them to the area's `projects` folder. **Write** is enough only if the probe (step 7) shows "write sufficed: ok" for your tenant:

   ```
   Grant-PnPAzureADAppSitePermission -AppId "<application-id>" -DisplayName "Kainow" -Site "https://<tenant>.sharepoint.com/sites/<site-name>" -Permissions FullControl
   ```

   or with Microsoft Graph (as an administrator):

   ```
   POST https://graph.microsoft.com/v1.0/sites/<site-id>/permissions
   { "roles": ["fullcontrol"], "grantedToIdentities": [ { "application": { "id": "<application-id>", "displayName": "Kainow" } } ] }
   ```

   Use the same for the source-area site. If Microsoft refuses `fullcontrol` when the permission is created, create it with `write` and then change it with `PATCH https://graph.microsoft.com/v1.0/sites/<site-id>/permissions/<permission-id>` and `{ "roles": ["fullcontrol"] }`. With only `write`, designating a storage Administrator fails as forbidden unless the probe has shown that `write` suffices. A OneDrive destination is the account's personal site, `https://<tenant>-my.sharepoint.com/personal/<account>`.
4. **Limit each Kainow library to the site owners.** SharePoint gives every file in a library the library's own permissions as well as the ones Kainow adds, so a library that site members can open would show every output to them. For each library Kainow uses: open the library, **Settings**, **Library settings**, **Permissions for this document library**, **Stop Inheriting Permissions**, then remove every group, person and sharing link except the site's **Owners** group. Kainow refuses to approve a library where anyone else can open it, names who, and warns on the Storage page if that changes later; it never removes those permissions itself. In the SharePoint admin centre set each of these sites' external sharing to **Only people in your organization**, so no guest can be invited.
5. **Connect Kainow.** Sign in as an Enterprise Administrator and open **Settings › Storage**. Enter the tenant ID, the application ID and the client secret, with a reason; the secret is stored encrypted with the protected key and never shown again (without the protected key it cannot be saved). Choose **Check connection**: it should say "Connected". Turn directory lookup on only if you added `User.ReadBasic.All` in step 2.
6. **Add and approve the destinations.** Add the source-area library (exactly one) and one or more output libraries by the site address and the library name, check each one and approve it with a reason. Then designate the people who may open the source area directly (storage Administrators; never yourself), and choose each project's output destination in its settings (or let projects choose). The go-live checklist step "Connect storage and approve the source area" then ticks itself; until it does, source files stay in the database and are moved to the source area once it is approved.
7. **Check it against your tenant (recommended).** With the provided Compose setup (the `api` service already has the database address and the protected key):

   ```
   docker compose run --rm api node dist/storage/probe-storage-cli.js --destination "<label>" --test-account <person@your-domain> --granted fullcontrol
   ```

   Outside Docker: `DATABASE_URL=... KAINOW_PROTECTED_KEY_FILE=... npm run probe-storage -- --destination "<label>" --test-account <person@your-domain> --granted fullcontrol`.

   It works in its own folder, removes it permanently afterwards, prints one line per check and never prints the secret or a token. `--granted` says which site permission you gave in step 3. To find out whether `write` is enough in your tenant, grant `write` instead of Full control on one site, run the probe against a destination there with `--granted write`, and keep `write` only if it prints "write sufficed: ok". Send the output to whoever looks after Kainow. The output may name the people and groups who can open the library, so check it before you send it on.

To stop Kainow reaching a site, remove the site permission of step 3 (or delete the client secret in Entra). Files Kainow filed stay where they are; Kainow never deletes a filed output.

## Sign-in with Microsoft and Google

Staff sign in with your organisation's Microsoft account (Microsoft Entra ID), so your organisation's own Microsoft rules, including its phone check (multi-factor authentication), apply to Kainow. External partners (people from other organisations, if you allow them) sign in with a Microsoft or Google account that uses the address they were invited on. Emailed six-digit codes stay for the first Administrator's setup and for Administrator recovery. Kainow asks Microsoft and Google only for the person's name and address; it never asks for mail, files or directory access through sign-in, and it stores no Microsoft or Google tokens.

`APP_URL` in `.env` must be the address people use to reach Kainow (over HTTPS for real use): both redirect addresses below are built from it, and Microsoft and Google send people back only to the exact address you register. The examples use `https://kainow.example.org`; use your own.

### 1. Register Kainow in Microsoft Entra

You need a Microsoft Entra administrator.

1. **Register an application.** In the Microsoft Entra admin centre choose **App registrations**, then **New registration**. Give it a name such as "Kainow sign-in". We recommend a **separate registration** from the email sender and the storage connection, so each keeps only the permissions it needs.
2. **Choose who may use it.**
   - **Single tenant** ("Accounts in this organizational directory only"): staff only. Many organisations' policies require this. External partners then sign in with Google.
   - **Multitenant and personal accounts** ("Accounts in any organizational directory and personal Microsoft accounts"): staff and external partners alike may use the Microsoft button. Kainow still lets staff in only through your own tenant. Turn on **Accepts other organisations** in Kainow (step 4 below) only with this choice.
3. **Set the redirect address.** Under **Redirect URI** choose the **Web** platform and enter `<APP_URL>/api/auth/oidc/microsoft/callback`, for example `https://kainow.example.org/api/auth/oidc/microsoft/callback`. Kainow's Sign-in settings page shows the exact address to copy.
4. **Note the IDs and make a secret.** On the overview page note the **Directory (tenant) ID** and the **Application (client) ID**. Under **Certificates & secrets** make a **New client secret** and copy its **Value** at once (it is shown only once). Note when it expires, and replace it in Kainow before then.
5. **Permissions.** Kainow needs only the default delegated permissions `openid`, `email` and `profile` (Microsoft Graph). Add nothing else.
6. **Require the phone check for Kainow.** Under **Protection**, **Conditional Access**, make a policy that applies to all users (or the staff who use Kainow), with **Target resources** set to this Kainow application, and under **Grant** choose **Require multifactor authentication**. Turn it on. Microsoft then asks for the phone check on every sign-in the policy covers, before Kainow sees anything. If your tenant has no Conditional Access licence, Microsoft's **security defaults** also require it, for every application. Kainow records whether Microsoft reported the check, but never enforces it itself.

### 2. Make a Google OAuth client (for external partners)

Needed only if external partners should sign in with Google, which they must if your Microsoft registration is single tenant.

1. In the Google Cloud console, make or choose a project for Kainow. Under **APIs & Services**, **OAuth consent screen**, set the app name, a support address and the user type **External** (external partners are not in your organisation). Kainow needs only the scopes `openid`, `email` and `profile`.
2. Under **Credentials** choose **Create credentials**, **OAuth client ID**, application type **Web application**.
3. Under **Authorised redirect URIs** add `<APP_URL>/api/auth/oidc/google/callback`, for example `https://kainow.example.org/api/auth/oidc/google/callback`.
4. Copy the **Client ID** and the **Client secret**.

External partners' own phone check belongs to their Google or Microsoft account. Kainow asks them once to turn on 2-step verification and shows, where the provider says, "Phone check: confirmed at last sign-in" or "Phone check: not reported".

### 3. Enter them in Kainow

You need the protected key installed (see "Protected key"): without it the secrets cannot be saved.

1. Sign in as an Enterprise Administrator and open **Settings**, **Sign-in** (in the Work rules group).
2. In **Microsoft sign-in** enter the tenant ID, the application (client) ID and the client secret. Turn on **Accepts other organisations** only if the registration accepts other organisations and personal accounts (step 1.2). Save with a reason.
3. In **Google sign-in** enter the client ID and the client secret, if you made them. Save with a reason.
4. Choose **Test Microsoft sign-in**. This is a real sign-in: Microsoft asks you to sign in (with its phone check), and on success your Kainow account is linked to your Microsoft account and this session counts as a Microsoft sign-in. **Test Google sign-in** only checks the connection: it reports "Google sign-in works" with the Google account's address and signs no one in.

The secrets are stored encrypted with the protected key and never shown again; typing a new one replaces the saved one. Each connection reads "Set up", "Not set up" or "Failing" with the reason. Every change is recorded with your reason and without the secret.

Start a sign-in (or a Test) in one tab at a time: starting one in two tabs at once makes the first tab's sign-in expire.

### 4. Turn off everyday emailed codes

After the update, everyday sign-in with emailed codes stays **On**, so nobody is locked out before Microsoft sign-in works. Once the Microsoft test has passed, on the same page turn **Everyday emailed codes** Off with a reason. Kainow refuses unless Microsoft sign-in is set up and you signed in to this session with Microsoft ("Sign in with Microsoft first, so we know it works for you."). From then on a code is sent only for a setup invitation or a recovery link. The go-live checklist step 2, **Set up Microsoft sign-in and turn off everyday emailed codes (optional)**, then ticks itself. An organisation without Microsoft 365 skips that step: everyone keeps signing in with an emailed code, and go-live still closes (Product Owner decision for v0.1, 5 December 2026).

If a later change to the tenant or application ID is mistyped, staff cannot sign in. Recover with the emailed recovery link (see "Recovery custodian") and correct it.

### 5. Allow external partners (optional)

Under **Settings**, **Access**, the **External partners** box turns on **Allow external partners**, with a reason. Kainow refuses until Google, or Microsoft with **Accepts other organisations**, is set up, because external partners never sign in with an emailed code. While it is on, a project's Project Manager, Owner or Sponsor may invite any address as an external partner. External partners see only their own projects.

### Web server logs

An invitation link passes through the sign-in page's return address, so it can appear in the access log of a reverse proxy or web server in front of Kainow. Do not log query strings for Kainow, or keep those logs protected and short-lived, as you would the invitation emails themselves.
