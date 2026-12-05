# Building the user guide

The guide's pages are the Markdown files one folder up. This folder holds the tools that check them, retake their screenshots and build the printable PDF. Run everything from this folder after `npm install`.

| Command | What it does |
| --- | --- |
| `npm run check` | Checks every page: links and images resolve, no address outside `example.org` / `example.com` / the reserved `.example` domain (external partners' dummy domains, such as `partnerco.example`), no decision numbers (such as D145), no TODO, TBD or XXX. Exit code 1 when something is wrong. |
| `npm test` | Tests the check itself. |
| `npm run pdf` | Builds `../Kainow-User-Guide.pdf` from the pages, in contents order. Run it after editing any page, and commit the PDF with the page. |
| `npm run seed`, `npm run shots` | Rebuild the demo and retake the screenshots (below). |

## Retaking the screenshots

The screenshots come from the guide's own copy of Kainow, running on its own database, `kainow_guide`, in the test PostgreSQL container (`kainow-testdb`, 127.0.0.1:55432), on port 3471. It never uses another database or the demo on port 3410. Every person in it is a dummy at Example Organisation (`example.org`), and nothing is emailed: sign-in codes and emails go to `.run/api.log` and `.run/worker.log`.

1. Build the app once: in `app/`, `npm ci`, `npm --prefix web ci`, `npm run build`, `npm run build:web`.
2. `sh reset-db.sh` empties and migrates `kainow_guide` and sends Ada Admin's setup invitation (into the log). Stop the app first if it is running.
3. `sh start-app.sh` runs the API and the worker. Leave it running: the seed needs the worker (it shares an item with the sub-projects through the worker's queue).
4. `DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/kainow_guide KAINOW_API_LOG=.run/api.log npm run seed` makes the organisation, its people and the project "Library refurbishment" (tasks with "starts after" links and a late forecast, a discussion, a meeting with AI draft minutes, a Restricted note, resources, a budget and spending, a registered output and a change waiting for approval), a Deferred project, the parent project "Branch reading programme" with two started sub-projects, and Sam Sponsor's leadership access. The AI's work (a finished run on the kick-off notes, the meeting's draft minutes) is written as Kainow writes it; no AI provider or key is used. It takes a few minutes. Run it on a freshly reset database only.
5. `KAINOW_API_LOG=.run/api.log npm run shots` retakes every screenshot into `../images/`; `npm run shots -- home reviews` retakes only those. A shot that cannot see the text it waits for prints a WARNING and is still taken: look at it. It uses the installed Chrome; set `CHROME_CHANNEL=` to use Playwright's own Chromium instead (after `npx playwright install chromium`).

Kainow sends at most one sign-in code a minute to each person, so a run that signs the same person in twice waits a minute in between.

Look at every new image before committing it: no error message, no empty page that should have content, only dummy names.

## Keeping the guide current

When a change to Kainow alters a screen, update the page that describes it in the same pull request, retake its screenshot if the picture changed, and rebuild the PDF. `differences.md` lists where the app and Kainow's design documents disagree; it is for the Product Owner, not part of the guide.
