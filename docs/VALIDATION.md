# Validation — 2 December 2026

## Passed

- TypeScript checking and optimized Vite production build.
- **83 database-backed tests against a real MongoDB 7.0.24 replica set**, including real transactions, rollback, duplicate/stale input, independent approvals, posted-record protection and concurrent different sales competing for stock.
- Accounting checks cover FIFO/WAC, AR/AP allocations/credits/refunds/advances, GRNI, control reconciliation, FX settlement/revaluation/revalued credits, withholding, counts/reservations/returns, POS mixed tenders/refunds/closing, banking/cheques/plans, assets and fiscal closing.
- All 19 original catalog dataset endpoints were exercised; selected amounts, historical balances and reconciliation are asserted separately. An endpoint returning data is not proof of every specialized report layout or enrichment field.
- **30 Chromium 141 browser checkpoints** against the production frontend and real HTTP Express API using an explicitly injected test database model: login, filtering, sorting, Excel/PDF contents, master edits, invoice/receipt posting, universal search, operational report generation, implemented module navigation, partial credit, advance, catalog TB, monthly comparisons and mobile navigation. New browser checks cover report filtering/totals/currency exports, saved defaults after reload, nested AND/OR, hidden filter columns, multi-sort priorities, pagination, exports across all matching pages and money-range filtering. Workspace panels, Favorites, screen filtering, desktop/mobile keyboard navigation, contact search, header type reset, record opening and empty feedback also passed. New visual assertions cover orange header color/height, the release marker, help, panel position, tooltip-labelled icon exports and selected-row highlighting. Desktop grid/workspace and mobile panel renders were inspected. No unexpected JavaScript errors.
- Production dependency audit: zero known advisories at validation time.

## Search verification

Four new real-database tests cover contact fields, literal punctuation, multi-word and related-record lookup, stable 100-row pagination, invalid inputs, company isolation and permission-filtered reference joins. Search still scans authorized company records in memory; no large-data latency or live Atlas claim is made.

## Grid metadata and financial preservation

Saved-view tests verify private/shared access, per-user defaults, version conflicts, schema validation and company/screen grants. A posted invoice/journal/stock snapshot is unchanged after saved-view mutations. No tests establish the missing Lakrasa manufacturing, GIN or high-value control workflows; read LAKRASA-REQUIREMENTS-REVIEW.md.

## Environment and boundaries

Runtime was Node.js 24.22.3; deployment package targets Node.js 22.x. MongoDB 8 initially aborted under this environment's system/CPU restrictions. MongoDB 7 with Unix sockets disabled started successfully and the integration suite passed. The bundled real test defaults to this verified MongoDB version. This is separate from the model and browser suites; there is no automatic fallback to a test double.

The final suite contains 83 database-backed tests plus 16 pure grid-query tests, all 99 passing. Earlier model suites also passed during development; final release integrity claims are based on the real replica-set results and the explicit browser-model boundary above.

No tests connected to your MySQL database, Atlas account or Vercel account. Live Atlas/Vercel deployment, Node.js 22 execution, migrated business-record reconciliation, restore rehearsal, large-data load tests, every report layout and external security/compliance review remain unverified. Read COVERAGE.md before a cutover.

Run `npm test` for the replica-set suite. It uses only a disposable test database. For Atlas use `npm run test:atlas -- --reset-test-database` with a dedicated test user/cluster. The Atlas runner resets only kruxus_automated_test. Never run tests against real financial records.

Run `npm run test:browser:install`, then `npm run test:browser` for the Chromium checks. Optional PLAYWRIGHT_CHROMIUM_EXECUTABLE can select a compatible installed browser; the normal path uses Playwright's own headless Chromium.

Internal screenshots, download fixtures, dependencies, generated dist files, transient logs, database binaries, credentials and backups are excluded from the source ZIP.

## Bank release 1.5

Final full suite: 99 passed, zero failed/skipped, real MongoDB replica set (50.996 seconds). The synthetic 500-line exact-reference matching fixture completed in 7.702 seconds. It does not measure real-data match accuracy or a human reconciliation time. 30 browser checkpoints passed with zero JavaScript errors; the two new checkpoints cover statement import/matching and submission/self-approval prevention/PDF download. Desktop bank workspace and mobile navigation screenshots were inspected. TypeScript/Vite build passed with the existing bundle-size advisory; production dependency audit had zero known advisories. No live Atlas, Vercel or email account was accessed. See BANK-SPEC-COVERAGE.md for remaining boundaries.

A final bank-only rerun after the supplier-account matching adjustment also passed all 22 bank tests (19.851 seconds); its 500-line fixture took 6.705 seconds.
