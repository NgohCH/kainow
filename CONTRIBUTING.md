# Contributing to Kainow

## Upgrade promise

From v0.1.0 on, every version of Kainow upgrades a v0.1 database in place (D154):

- Migrations are forward-only. A schema change is a new file in `app/migrations/`; a migration that has been released is
  never changed, renamed or removed (the migration runner refuses a database whose applied migration changed or is missing).
- `app/src/upgrade/upgrade.db.test.ts` must pass. It restores the reference database in `tests/upgrade/` (see its
  README), applies the current migrations to it and checks the app still works on that data.
