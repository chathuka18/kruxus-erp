# Production acceptance — KRUXUS 1.6

This is a tested release candidate containing the requested workflow changes and production security/configuration improvements. It is not an independent production, accounting, penetration-test or statutory-compliance certification. Do not interpret a successful compilation or automated test as proof that every customer scenario is covered.

## What is verifiable in this package

- Transactional MongoDB postings and company-scoped permissions; stale/duplicate requests and balance controls.
- Separate AR/AP screens, memo lifecycle, receipts/payments/prepayments and matching accounting effects.
- Existing bank reconciliation protections retained.
- Browser sign-in uses an HTTP-only SameSite=Strict cookie. Production adds Secure. Existing bearer clients remain supported; browser code removes old stored JWTs on startup and login. Log out invalidates existing tokens for the same user.
- Cookie-authenticated mutations reject a different Origin host. APP_ORIGIN supports a known trusted public proxy origin. API data responses carry no-store.
- Production Express and Vercel configuration apply a restrictive same-origin CSP and frame/content-type protections. Inline styles remain permitted for the React/grid/report components. TLS terminates at the deployment platform or your own reverse proxy.
- Pinned dependency overrides remove the audited vulnerable glob chain from ExcelJS usage: archiver-utils uses glob 14.0.6 and ExcelJS uses unzipper 0.12.3. Import/export tests exercise the actual XLSX path; do not remove overrides casually.
- A Node 22 GitHub Actions workflow runs installation, production audit, real database tests, build and browser checks. The workflow file is included; it has not been executed in your GitHub account.

See VALIDATION.md and validation-results.json for the final local results and runtime versions. Test databases are disposable. No tests connect to your existing `erp` database.

## Acceptance in your environment

Before a client cutover, verify your Atlas/Vercel configuration, actual bank exports, periods/roles, opening balances, complete sales/purchase/payment/memo scenarios and report totals in an isolated staging database. Rehearse restoring a real backup into another database and compare reconciled totals. Nominate an owner for backups, failure monitoring and bank/financial approvals. Use individual accounts and test tenant isolation with actual assigned roles.

The package does not deploy itself or alter your Atlas/Vercel account. Its backup exporter is not a demonstration of a tested disaster-recovery restore. Atlas network rules, database-user scope, backup retention, provider plans/capacity and live alert delivery need account-level validation. No independent penetration test, MFA/SSO or statutory tax/report certification is supplied.

## Functional/capacity limits that remain

- Native-currency advance/credit wallets, arbitrary cross-currency advance applications, unrestricted credit-note reversal and advance-application reversal remain unsupported. FX document issuance/settlement and memo snapshots are supported, but unsupported wallet combinations fail explicitly.
- UOM is an item's base measurement unit. Conversion matrices, multi-segment subaccount masks and complete automatic dimension inheritance for every specialist legacy workflow are not included. Historical journals are not reclassified automatically.
- Increasing memos are financial charges with service/GL lines; additional stock must use the invoice/bill workflow. Decreasing memos reference original invoice/bill quantities and the existing return/credit rules.
- Master grids return paged responses but use a bounded server-side typed filter engine, not a fully indexed aggregation for arbitrary filters. Current master-grid bound: 50,000 records; one export: 20,000 matching rows. Other operational lists and global search still load/scan authorized company datasets. Load-test before exceeding the prototype's original three-client scale. No live Vercel/Atlas latency or sustained concurrency guarantee is made.
- Company base currency and used item type/costing/UOM policies are controlled. Existing document numbers and ledger records remain unchanged. New sequences are ordered allocations with audit gaps for drafts/voids, not legally gapless posted-only numbering.
- The earlier manufacturing, GIN and high-value-control gaps in LAKRASA-REQUIREMENTS-REVIEW.md are not solved by these AR/AP/UI adjustments.
- A zero-advisory audit describes the lockfile at validation time; future advisories require continued maintenance. The production bundle retains a size advisory for Excel/PDF dependencies; no live-device performance guarantee is inferred.

Read BANK-SPEC-COVERAGE.md for the bank-specific foreign-currency, scheduled email and real-data matching-rate limits.
