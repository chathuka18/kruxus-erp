# Validation — KRUXUS 1.6, 5 December 2026

Final target-runtime validation used **Node.js 22.23.5**, matching the package's Node 22.x deployment target.

- **125 automated tests passed, zero failed/skipped**: 109 database-backed tests against a real MongoDB 7.0.24 replica set plus 16 pure grid-query tests. Total time: 54.894 seconds.
- **40 Chromium browser checkpoints passed**, with no unexpected JavaScript or CSP errors. The production React build and real HTTP Express API were used with an explicitly injected database model. This browser model is separate from the real replica-set backend tests; it does not establish Atlas durability or deployment behavior.
- TypeScript checking and optimized Vite build passed under Node 22. Excel/PDF bundle-size advisories remain.
- Production dependency audit: zero known advisories at validation time. The dependency lockfile/install dry-run also passed. No independent penetration-test claim is made.
- Migration schema 5 was executed twice against a disposable real replica set. Hashes of financial records and user credentials remained unchanged; the schema marker became 5. Your actual database was not accessed.
- The synthetic 500-line exact-reference matching fixture completed in 6.471 seconds. This does not establish real-bank match accuracy or operator processing time.

## New financial/control checks

Independent invoice/bill sequence allocation and failed-request rollback; authorized unused-party deletion and reference protection; defined UOM and movement-unit immutability; invoice/item subaccount propagation; AR and AP partial/excess/unapplied payments and later applications without another bank movement; reversal protection; all four memo posting directions; stale and independent approvals; coexisting invoice/memo approval policies; foreign-currency memo native/base snapshots; structured P&L/ledger agreement; paged/filter/export master scope; cross-module/tenant denials; compact lookups; HTTP-only cookie login, cross-site mutation rejection and logout; malformed contact/bodies rejection; repeatable migration preservation.

## Browser coverage

Existing login, saved views, nested filters, multi-sort, pagination, exports, search, invoices, receipts, credits/advances, reports, bank matching and closing, desktop/mobile navigation remain covered. New checks exercise separate AP entry/payment, AR debit memo, AP debit adjustment, later receipt allocation, cash sale, default LKR, removal of duplicate search controls, column-local popup, UOM/subaccount/item setup, related workspace report catalogs, structured P&L PDF and cookie/CSP behavior. P&L, column filter, dense grids and desktop/mobile workspace renders were inspected.

The browser suite checks 40 checkpoints, not every possible button, state or accounting combination. See browser-test-results.json for the exact list. Tests do not access your real Atlas/Vercel accounts or send live email.

## Reproduce

Use Node 22, `npm ci`, then `npm test`. The real suite creates disposable databases; it does not silently fall back to the model. For browser checks install Chromium with `npx playwright install chromium --only-shell`, run `npm run build`, then `KRUXUS_TEST_CSP=1 node test/browser.mjs`. The GitHub workflow supplies these checks on Node 22. Never point a reset/test runner at financial records.

Before client cutover validate your live configuration, backup restore, customer-bank files, permission assignments, business scenarios and balances. No Atlas/Vercel release, live restore rehearsal, external security/compliance review or sustained multi-client load test has been performed. Read PRODUCTION-READINESS.md and REQUEST-COVERAGE-1.6.md for functional/capacity limits, including native FX wallets, conversion matrices and specialist dimension inheritance.

Internal screenshots, downloaded fixtures, credentials, database binaries, backups, dependencies and generated dist files are excluded from the source ZIP.
