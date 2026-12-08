# Implemented scope and parity boundaries

This release contains the complete source for this MERN implementation: frontend, backend, database setup/indexes, deployment configuration, tests and guides. It is substantially expanded from the earlier test edition. **It is not a claim of exact feature, screen, endpoint or report-layout parity with the original 199-route Spring Boot release.** The REST API is new and the old frontend is not a drop-in client for it.

## Connected workflows

| Area | Implemented |
|---|---|
| Access and setup | JWT/password hashing, login lockout, active users, memberships, staff module grants, user administration/token invalidation, companies, branches, cost centers and audits |
| Masters | Accounts, customers/suppliers with TIN, items/barcodes, FIFO/WAC/tracking policy, warehouses, tax rates/categories, banks and asset categories; controlled editing |
| AR/AP | Draft/post invoices and bills, partial credits, physical or value-only returns, unused credits/refunds/applications, advance receipt/payment/application/refund, partial/multiple allocations, settlement reversal and duplicate supplier-reference checks |
| Purchasing/sales | Quote/order confirmation, partial delivery/receipt, linked invoice/bill drafts, GRNI and no duplicate inventory posting; requisitions and supplier prices |
| Inventory | FIFO/WAC, lot/serial quantities, active serial uniqueness, expiry checks, openings, signed quantity/value adjustments, transfers with expiry preservation, independently approved counts with stale-stock protection, reorder listing |
| POS | Sessions, cashier/register ownership, mixed tenders, transactional sale and allocation, physical return/refund using original tenders, expected/counted cash and variance reason |
| Banking | CSV import, duplicate-line fingerprint, exact unique auto-match, reviewable candidates, manual match/unmatch, reconciliation approval/reopening, controlled reversal and supplier-payment-linked cheque clearing/bouncing |
| Finance | Balanced minor-unit journals, fiscal controls, recurring/deferred postings, dated FX trade values, realized FX settlement differences, unrealized revaluation, revalued-document credits, budgets and year closing |
| Assets | Capitalization or verified link to an existing acquisition journal, cumulative straight-line/reducing-balance depreciation, branch transfer and gain/loss disposal |
| Procurement | Three-supplier RFQ invitation, issued state, quote revisions/commercial terms, supplier selection, independent purchase-award approval before copied-PO confirmation |
| Repairs | Intake, diagnosis/quote/customer evidence, reservations protected against other stock issues, parts/labour WIP, unused-part return, independent QC, invoice/COGS, paid handover and warranty claim decisions |
| Tax | Inclusive/exclusive configured tax, categories, credit/reversal adjustments, withholding allocation/certificates/reversal workpaper and basic invoice printing |
| Reports | TB, P&L, BS, GL, cash movement, aging/statements, inventory/tax/asset/budget/payment reports, AR/AP/stock-to-GL controls; original 53 definitions connected to 19 source-backed datasets; table grouping/filtering, comparison columns and exports |
| Lists | Company/module-scoped universal search, per-list search/column filters/natural sorting, Excel and PDF export; versioned draft/master edits |

All financial, inventory and workflow updates use MongoDB transactions. A per-company write serializes competing postings; the driver's retry reevaluates stock/credit checks. The real integration suite includes concurrent different sales competing for insufficient stock.

## Remaining differences and limits

- Existing MySQL transactions and accumulated balances are **not automatically converted or reconciled**. Master CSV import is create-only; openings require a separately reviewed cutover. Never point a migration experiment at your original database.
- The UI reuses KRUXUS styles but is rebuilt. It is not the original collection of React pages with only its backend swapped.
- Foreign-currency trade invoices/orders, settlements and revaluation are supported. Cash/bank GL movements and reconciliation use company base-currency amounts. Dedicated foreign-currency bank-ledger balances, cross-currency bank transfers and foreign-bank statement matching are not ported.
- Credits/refunds and advance applications use base-currency credit balances. There is no separate native-currency credit-wallet or native-currency advance control ledger. FX differences on a revalued invoice credit require an explicit gain/loss account.
- The 53 catalog definitions and grouping engine are retained, but financial-statement presentation is a generic table/comparison view, not every original statutory layout. Cash-flow is a cash movement listing, not a certified indirect statement. Charts use a simple bar rendering. Some enrichment fields used by specialized original catalog views may be blank where no equivalent master/detail classification exists.
- Tax schedules/invoice prints are operational outputs. There is no electronic filing, external invoice certification or guaranteed jurisdiction-specific form compliance.
- Cost-center/branch dimensions are available on journal and trade revenue/expense lines; complete project/dimension allocation of every automated balance-sheet posting is not implemented.
- General ATP/reservations, automatic overdue interest, credit-note reversal, advance-application reversal, backdated inventory recosting and accumulated-depreciation import are not included. Several of these were also explicitly outside the supplied original release.
- Repairs reserve/issue a reservation as a whole; the independent quantity-based part-return workflow supports partial unused returns. File attachments, external warranty replacements and unattended warranty expiry processing are not implemented.
- RFQ issue does not send email. Fewer-than-three-supplier exception approval is not implemented. Recurring/deferred runs remain manual; there is no notification service/background scheduler.
- No MFA/SSO, reset-email service, distributed IP abuse service, managed database restore UI or external security certification is included.
- Workspace lists load the permitted company dataset. Large installations require server pagination, aggregation tuning, retention policies and load testing.
- Vercel/Atlas account deployment and Node.js 22 execution must be checked in the target account. Local validation used Node.js 24 and a real MongoDB 7 replica set, not your Atlas account.

Unsupported routes/actions fail explicitly. The normal application has no in-memory database fallback. The model database is injectable only when NODE_ENV=test.
