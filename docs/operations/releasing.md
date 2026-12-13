# Releasing Kainow

Only the Product Owner (PO) publishes releases. A release is an annotated git tag signed with an SSH key: a **final release** `vX.Y.Z`, or a **release candidate** `vX.Y.Z-rc.N` (N from 1), published as a GitHub pre-release (decisions D154, D155). An installation's updater installs a release only when the tag's signature verifies against the installation's own `release/release-signers` file (principal `kainow-release`, namespace `git`). Release candidates are offered only to installations already on a candidate of the same version; a final release is offered to everyone, and an installation on a final release is never offered a later candidate. Candidate numbers compare as numbers (`rc.10` is newer than `rc.9`), and `X.Y.Z` is newer than every `X.Y.Z-rc.N`.

**Releases are published from `NgohCH/sawitclean`**, the public repository made by the history rewrite (no organisation name or domain in its history). The first is the test release **`v0.1.0`**, after the candidates `v0.1.0-rc.1`, `v0.1.0-rc.2`, …; the run is `docs/release/v0.1-runbook.md`. A candidate installation is a test installation; the upgrade promise starts at the final `v0.1.0` (D154). Until the first candidate, nothing is tagged, pushed or published. The release key was created by the PO on 13 December 2026 and is listed in `release/release-signers` (fingerprint `SHA256:h5VwbIvGyRnUGGUmYoeLquBd02mqT2eH0ITMD7kymHc`).

## One-time setup (the PO, on the PO's own PC)

1. **Create the key.** The PO makes it; nothing in this repository creates, reads or stores it, and the builder never handles it.

   ```
   ssh-keygen -t ed25519 -C "kainow-release" -f <path-to-key>
   ```

   Give it a passphrase. This makes `<path-to-key>` (private, never leaves the PC and is never committed) and `<path-to-key>.pub` (public).

2. **List the public key.** Put one line into `release/release-signers`, in this format, and commit it:

   ```
   kainow-release namespaces="git" ssh-ed25519 AAAA...
   ```

   Take `ssh-ed25519 AAAA...` from the `.pub` file. Keep the comment line at the top of the file.

3. **Keep an offline copy of the private key**, in the same place and the same way as the backup-key recovery copy described in INSTALL.md. If the key is lost, installations cannot verify new releases until the signers file is replaced (see Rotating the key).

4. **Tell git which key signs.** In the repository, with the path from step 1:

   ```
   git config user.signingkey <path-to-key>
   ```

   (`gpg.format=ssh` is set by the script for its own commands.) Use `ssh-agent` if you do not want to type the passphrase for each signature.

5. **Publish the key before `v0.1.0-rc.1`.** Installations check the key in `release/release-signers` against the one printed in INSTALL.md ("Install", "Get the code at a signed release") and on the release's GitHub page. Before making `v0.1.0-rc.1`, replace that line in INSTALL.md with the public key line and its fingerprint (`ssh-keygen -lf <path-to-key>.pub` prints `256 SHA256:… kainow-release (ED25519)`), commit it, and put the same two on every GitHub release page.

## Making a release

1. On `main` of a clone of `NgohCH/sawitclean` (`origin` is `https://github.com/NgohCH/sawitclean.git`), up to date with `origin/main`, with a clean working tree.
2. Check that `CHANGELOG.md` has a section headed `## X.Y.Z` or `## X.Y.Z-rc.N` with this release's entries. `## 0.1.0-rc.1` is already there; for a later release, add the section and move into it the entries from `## Unreleased` that it ships. Any change to it reaches `main` through a pull request with CI green. The section is the release notes and the tag message.
3. Rehearse, from the repository root. This works in a throwaway clone and pushes nothing:

   ```
   node scripts/release.mjs <X.Y.Z | X.Y.Z-rc.N> --dry-run
   ```

4. Release:

   ```
   node scripts/release.mjs <X.Y.Z | X.Y.Z-rc.N>
   ```

The script refuses unless: `origin` is `NgohCH/sawitclean` (`https://github.com/NgohCH/sawitclean.git` or `git@github.com:NgohCH/sawitclean.git`, and any push URL the same); it is on `main`; the tree is clean; `main` equals `origin/main`; the version is greater than every existing release tag (candidates included); the key in `user.signingkey` is listed in `release/release-signers`; `CHANGELOG.md` has a non-empty section for the version; and, **for a final release only**, the feedback email is set in `app/web/src/release-info.ts` (`RELEASE_FEEDBACK.email`; "Set the feedback email in app/web/src/release-info.ts before a final release.") and the same address is in `SECURITY.md` in place of its placeholder ("Put the feedback email in SECURITY.md before a final release …"). A candidate is allowed with the email still empty. Then (with `X.Y.Z` below standing for the whole version, `-rc.N` included) it sets the version in `app/package.json`, `app/package-lock.json`, `app/web/package.json` and `app/web/package-lock.json`, sets every `image: kainow-<name>:X.Y.Z` line in `compose.yaml` (app, ops and updater), commits "Release vX.Y.Z", makes the signed tag, and verifies the tag the same way an installation will: against this release's `release/release-signers` and against the one of the previous release (the highest existing release tag), which is what installations on it trust. It also refuses when a `compose.yaml` line naming a `kainow-` image would not carry `X.Y.Z` (write them as `image: kainow-<name>:X.Y.Z`). If verification fails it stops before pushing. Otherwise it asks:

```
Push vX.Y.Z to origin and create the GitHub release? (yes/no)
```

`yes` runs `git push origin main <tag>` and `gh release create <tag>` with the same notes, adding `--prerelease` for a candidate (`gh` must be installed and signed in). Anything else leaves the commit and tag on the PC only. Dependencies: Node.js, git and `ssh-keygen`; the script adds none.

## Repository settings on `sawitclean`

Set when the repository goes public (at `v0.1.0-rc.1`, `docs/release/v0.1-runbook.md` Task 11 step 5) and kept from then on:

- **Issues on**, with the labels the issue templates in `.github/ISSUE_TEMPLATE` apply: `bug`, `install`, `suggestion`.
- **`main` protected**: a pull request is required, CI must pass, force-pushes and deletion are refused.
- **"Include administrators" off** (in newer GitHub wording, "Do not allow bypassing the above settings" off). The release script pushes the "Release vX.Y.Z" commit and its tag straight to `main` (`git push origin main <tag>`), and the signed tag must point at that exact commit, so it cannot go through a pull request. The PO, as the repository's administrator, is the only one who can push past the protection, and does so only through `scripts/release.mjs`. Every other change, the PO's included, goes through a pull request with CI green.

## Rotating the key

A release may change `release/release-signers` (add the new key, and in a later release remove the old one). The new key's first release must still be signed with a key the installations already trust.

When the updater installs a release, it first verifies the tag against the installation's current signers file, and only then copies that release's `release/release-signers` over it. So: release N adds the new key (signed by the old key); once installations have updated, release N+1 can be signed by the new key and may drop the old one.

If the key is lost or an installation has fallen behind a rotation, replace its `release/release-signers` by hand as INSTALL.md describes, checking the key against the one printed in INSTALL.md and on the GitHub release page.
