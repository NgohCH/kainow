# Upgrade reference database (D154)

From v0.1.0 on, every later version of Kainow must upgrade a v0.1 database in place. `reference.sql.gz` is that database:
a plain-SQL dump (`pg_dump --inserts --no-owner --no-acl`, gzipped) of a small installation, and
`app/src/upgrade/upgrade.db.test.ts` restores it into the test database, applies the current migrations to it, starts the
app on it, signs in as its Administrator, lists the projects and runs one worker tick. The test skips (with a message)
when the file is missing.

## What it holds

Only example data (`example.org`, dummy names), made by `app/src/upgrade/reference-seed.ts`:

- "Example Organisation" (`example.org`), registered, with 2 departments (Operations, Finance);
- 6 people: the Administrator `admin@example.org` and five Members (`ada`, `ben`, `cleo`, `dan`, `eve` at `example.org`);
- 3 Active projects (the Administrator is Owner of each), each with 2 tasks and 1 decision authorised from proposals;
- in the first project, a note with an extraction run of 2 proposals waiting for review, a person's proposal waiting, and a
  discussion of 2 messages;
- the go-live checklist ticked and closed;
- every migration applied up to the version that made it (`schema_migrations`, with each migration's checksum).

## A stand-in until v0.1.0

The file committed now is a **stand-in** made from the current build (migrations up to `0053_rc_release_tags.sql`), so the
test has something to run on. When v0.1.0 is released it is replaced by a reference made from a real v0.1.0 installation
(sub-project 11b, Task 19), and from then on it is not regenerated: it stays the v0.1 database every later version upgrades.

## The rule it enforces

D154: a migration that the reference has applied must never be changed or removed. The migration runner refuses a database
whose applied migration has a different checksum or is missing from disk, so changing one fails this test. Migrations are
forward-only: a schema change is a new migration file.

## Making it

`npm run make-upgrade-reference -- <out.sql.gz>` (in `app/`, after `npm run build`), with `DATABASE_URL` naming an **empty**
database (it refuses one with an organisation or people). It applies the migrations, seeds the organisation above, and runs
`pg_dump` from `PATH`, or the command in `KAINOW_PG_DUMP` (a command and its leading arguments, separated by spaces). When
that `pg_dump` reaches the database by another address (inside a container), set `KAINOW_PG_DUMP_DATABASE_URL`; it
defaults to `DATABASE_URL`.

The stand-in was made against the local test database container, whose tools have `pg_dump`:

```sh
docker exec kainow-11b-testdb psql -U postgres -c "DROP DATABASE IF EXISTS kainow_ref" -c "CREATE DATABASE kainow_ref"
cd app && npm run build
DATABASE_URL=postgres://postgres:test@127.0.0.1:55444/kainow_ref \
KAINOW_PG_DUMP="docker exec kainow-11b-testdb pg_dump" \
KAINOW_PG_DUMP_DATABASE_URL=postgres://postgres:test@localhost:5432/kainow_ref \
  npm run make-upgrade-reference -- ../tests/upgrade/reference.sql.gz
```

From a v0.1.0 installation, run the same against an empty database of that installation's PostgreSQL with the v0.1.0
build (for example from the `ops` image, which has the PostgreSQL tools).

Before committing a new reference, check it is small (under 1 MB) and holds only example data:

```sh
zcat tests/upgrade/reference.sql.gz | grep -oiE "[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}" | sort -u   # only @example.org
```

## How the test reads it

The test uses only the Node `pg` client, so it needs no `psql`: it gunzips the file, drops only the two psql
meta-commands pg_dump writes (the `\restrict` and `\unrestrict` lines; any other line starting with a backslash is kept,
as it can be part of a multi-line text value), and runs the rest as one multi-statement query on its own connection (the
dump empties `search_path` for that session).
