# Keep existing data safe

## Upgrading to KRUXUS 1.6.0 (from any earlier MERN release)

1. `npm run backup` in your current folder; keep the backup and `.env` private.
2. Extract 1.6 into a new folder, copy the same `.env` (same `MONGODB_URI`, `MONGODB_DB`, `JWT_SECRET`).
3. `npm ci`, then `npm run migrate`: it verifies indexes and, per company, adds sub-accounts (1210–1250), statement lines, units of measure, currencies, RM/WIP/FG/HV stores and control settings. Posted records are never rewritten and it is safe to run twice. If you skip it, the first administrator login runs the same upgrade.
4. Start (`npm run dev` + `npm run frontend`) or redeploy to Vercel with the unchanged environment variables.
5. Check balances in Finance › Financial statements (trial balance must show "Balanced") and review Administration › Control settings.

Details: [RELEASE-1.6.md](RELEASE-1.6.md).


## If your current application uses Spring Boot/MySQL

This is a separate MongoDB application. Extract it into a new directory. Do not run APPLY-TO-EXISTING.sh, overwrite your original .env, delete Docker volumes, restore a SQL dump into MongoDB or point this project at the original MySQL port. Retain your original project and SQL backup.

Use a new MongoDB database for evaluation. Existing MySQL records are not automatically migrated. Master CSV imports and reviewed opening transactions are available, but a complete historical cutover needs its own field mapping and reconciled migration.

## If you already initialized the earlier MERN edition

1. Keep its .env private and run `npm run backup` from that earlier MERN directory.
2. Stop the old Node/Vite processes with Control+C.
3. Extract this release into a separate directory. Copy your earlier MERN .env into it only when intentionally keeping that same MongoDB test database. Do not use the Java/MySQL .env.
4. Run `npm ci` and `npm run migrate`.
5. Do not run setup over an existing .env. Do not run bootstrap on an initialized database; it refuses rather than resetting users.
6. Start with `npm run dev`, then `npm run frontend` in a second Terminal.
7. Verify current balances, stock valuation, AR/AP reconciliation and existing records before new entries.

The migration command creates/verifies indexes and records a schema version. It does not rewrite journals, delete collections, reseed users or replace business records. New workflow collections are created as needed. Existing base-currency records remain readable using compatibility defaults.

## MERN 1.2.0 on your existing Vercel deployment

1. Run `npm run backup` from your working MERN folder. Keep its backup and private `.env` outside the source archive.
2. Extract the update into a separate folder. Copy your old MERN `.env` locally, keeping exactly the same `MONGODB_URI`, `MONGODB_DB` and `JWT_SECRET`.
3. Run `npm ci`, then `npm run migrate`. Schema version 4 verifies bank and metadata indexes. It does not transform existing documents, journals, stock or users.
4. Run `npm run dev` and, in a second Terminal, `npm run frontend`. Sign in and compare existing records and balances. Follow GRID-GUIDE.md.
5. Replace your existing Vercel project's source and redeploy frontend and API together. Keep its environment variables and Atlas database unchanged. For GitHub deployment, commit source without `.env`, backups, `node_modules` or `test-output`.
6. Check login, existing invoices, stock totals, saved filters and exports at your deployed URL. Your live Atlas/Vercel account was not tested here.

Do not run setup, bootstrap or demo against the initialized database. Do not delete collections, change the database name or import SQL. Saved-filter metadata is separate from financial records.

## MERN 1.3.0 workspace/search update

Follow WORKSPACES-AND-SEARCH.md. Back up first and retain your existing .env, database name and JWT secret. Install with npm ci and verify npm run build. There is no new financial migration beyond schema version 3 from release 1.2.0. Favorites/recent-screen preferences are browser-local. Do not rerun setup, bootstrap or demo. Redeploy frontend and API together to your existing Vercel project with the same server environment variables.

## MERN 1.4.0 visual redesign

Read UI-UPDATE-1.4.md. Stop the old API and frontend, extract the new source separately, copy the current working .env, run npm ci and npm run build, then start BOTH commands from the new folder. The visible build check is an orange header and KRUXUS 1.4.0 in the sidebar footer. Do not rerun setup/bootstrap/demo. Version 1.4.0 requires no new database migration from 1.3.0. For Vercel, deploy a commit containing the new frontend source; redeploying an old source commit will retain the old UI.

## Release 1.5 bank workflows

Follow BANK-RECONCILIATION-GUIDE.md. Keep your existing MERN database and JWT secret, back up, run npm ci and npm run migrate. New payments need bank references/methods. Repair legacy metadata in Missing references; do not repost old transactions. Assign an independent Finance Manager before closing.
