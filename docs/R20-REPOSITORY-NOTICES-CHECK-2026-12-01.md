# R20 repository notices check (1 December 2026, v0.1 hardening)

R20 in the [Remaining Design and Verification Register](Kainow-V1.0-Remaining-Design-and-Verification-Register.md) asks to confirm the AGPL-3.0-only licence file, the ownership notice and the notices owed to dependencies. A first check on 8 November 2026 (never merged) found the gaps below; this record redoes the check on the current code and records the fixes. It is not legal advice: the findings follow the licence texts as written.

## How it was checked

- Every production dependency was listed with `npm ls --omit=dev --all` in `app/` (what the image installs) and in `app/web/` (what the web app's bundle ships), and each package's declared licence and licence files were read by the generator `app/src/notices/notices.ts`.
- The image was built (`docker build --target runtime app`) and the generated file read from it.

## Licences of what ships

| Where | Components | Licences |
| --- | --- | --- |
| Server (image `node_modules`) | 180 in the Linux image (179 on Windows: the image installs two Linux builds of `@napi-rs/canvas`, gnu and musl, both MIT, in place of the Windows one) | MIT 153, ISC 7, Apache-2.0 7, BSD-2-Clause 4, BSD-3-Clause 3, BSD 1, MIT-0 1, 0BSD 1, Unlicense 1, MIT AND Zlib 1, MIT OR CC0-1.0 1, MIT OR GPL-3.0-or-later 1 (`jszip`; MIT applies), none named 1 (`png-js`, which ships the MIT text) |
| Web app (bundled) | 5 | MIT 3 (react, react-dom, scheduler), OFL-1.1 2 (Instrument Sans and Literata fonts) |
| Other bundled files | 1 | OFL-1.1 (Noto Sans fonts used in PDF outputs, `app/assets/fonts`, with their `OFL.txt`) |

All are permissive and may be combined with AGPL-3.0-only code. No Apache-2.0 package ships a NOTICE file that would have to be carried along.

## Findings and what was done

| # | Finding | Done |
| --- | --- | --- |
| 1 | No file named a copyright holder. | `NOTICE` at the repository root (copyright line, the AGPL-3.0-only grant, the source location); the copyright line in the README; `"author"` in both `package.json` files. |
| 2 | The image did not contain the licence (the build context is `app/`, the licence is at the root). | `app/LICENSE` and `app/NOTICE` are copies of the root files (a test fails if they differ) and are copied into the image at `/app`. |
| 3 | The web app's bundle drops its dependencies' notices (React's MIT notice, the fonts' OFL). | An image build stage writes `THIRD-PARTY-NOTICES.txt` from the installed production packages of the server and the web app, plus the PDF fonts' `OFL.txt`: name, version, licence and the package's licence file. |
| 4 | Nine MIT server packages ship no licence file (the `@napi-rs/canvas` native builds, `@tokenizer/token`, `brotli`, `dfa`, `fontkit`, `isarray`, `pg-types`, `pgpass`, `standardwebhooks`). | For these the notices file carries the MIT text with the author named in `package.json` and says that the package has no licence file. |
| 5 | No offer of the source to people using Kainow over a network (AGPL-3.0 section 13). | The server answers `GET /about` (version, licence, source address) and serves `/LICENSE.txt`, `/NOTICE.txt` and `/THIRD-PARTY-NOTICES.txt`, all without sign-in. The **About Kainow** page (`#/about`), linked from every page's footer and from under the sign-in box, shows them. The source link points at the running release's tag in the repository the release check reads; `KAINOW_SOURCE_URL` overrides it for a modified copy (INSTALL.md, "Licence and source code"). |
| 6 | `app/web/package.json` declared no licence. | `"license": "AGPL-3.0-only"` added. |

## Still open

- SPDX headers in source files (optional).
- The web bundle contains a few lines of Vite's own runtime helpers (MIT). Vite is a build tool and is not listed as a dependency; since 4 December 2026 its licence is listed under "Other bundled files" (`app/assets/licences/vite-MIT.txt`).
- Not covered: the `technical-baseline/` spike (not shipped); the PostgreSQL 16 and Node.js base images, whose licences come with those images; any terms attached to the content people put into Kainow.
