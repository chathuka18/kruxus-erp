# KRUXUS — MERN source project

**Current release: 2.7.** A fiscal calendar that starts in the month you choose, fields linked to their records everywhere, approval flows with names, and an audit file with checks, schedules, samples and the full history. Read [docs/RELEASE-2.7.md](docs/RELEASE-2.7.md).

**2.5:** Company access set under Users, VAT returns, as-at ageing and statements, reversals, cheque register, automations that run without a server timer, and a checker for your own site (`npm run verify:live`). Read [docs/RELEASE-2.5.md](docs/RELEASE-2.5.md).

**2.4:** GL batches by module (AR, AP, CA, FA, IN, MF, PM, TX, GL) with two-way links to source documents, journal transactions import, the GL transaction register, and live data-driven dashboards for every area. Read [docs/RELEASE-2.4.md](docs/RELEASE-2.4.md) (2.3: [docs/RELEASE-2.3.md](docs/RELEASE-2.3.md)).

**2.2:** Bins inside warehouses (put-away, serial-by-bin search, pick rules, QC bins), approved stock adjustments, store-keeper goods receipts, zero-rated/exempt VAT lines and SSCL accrual. Read [docs/RELEASE-2.2.md](docs/RELEASE-2.2.md).

**2.1.0:** Cheque printing on CTS leaves with calibrated layouts, payment methods from one master, and provider licence controls per tenant (features, companies, users, expiry). Read [docs/RELEASE-2.1.md](docs/RELEASE-2.1.md).

**2.0.0:** Multi-tenant platform (one database per client), roles and company access, enable/disable features per company, approval maps (multistage, parallel, conditional, delegation, My approvals), automation schedules, opening-balance imports, decision dashboard and go-live checklist. Read [docs/RELEASE-2.0.md](docs/RELEASE-2.0.md).

**Release 1.9.0.** Standard ERP structure: every workspace ordered Transactions / Processes / Inquiries / Reports / Profiles / Preferences; new Fixed assets and Cash management workspaces; classes, entry types, reason codes, deferral codes; attachments on every record; Excel/CSV data import with templates. Read [docs/RELEASE-1.9.md](docs/RELEASE-1.9.md).

**Release 1.8.0.** Projects & Job Financial Management (admin-activated): jobs and sub-jobs, versioned budgets with control, commitments, IOUs, timesheets, material issues, overhead allocation, milestone billing, live job P&L with ETC/EAC, closure checklist, PM/Finance/Management dashboards, 14 project reports, and a team access guide. Read [docs/RELEASE-1.8.md](docs/RELEASE-1.8.md). Earlier: [1.7](docs/RELEASE-1.7.md) — sequence numbering, IRD tax invoices, document screens, SO → invoice, simple bank reconciliation, business profiles.

**Release 1.6.0:** Full AR/AP separation, Lakrasa procure-make-sell flow (PR → PO → GRN → bill, production batches, invoice → GIN), standard financial statements, dashboards, single top search, segment hubs and Acumatica-style filters. Read [docs/RELEASE-1.6.md](docs/RELEASE-1.6.md) first and run `npm run migrate` on your existing database.

**Release 1.5.0:** Four-phase bank reconciliation update. Read [docs/BANK-RECONCILIATION-GUIDE.md](docs/BANK-RECONCILIATION-GUIDE.md) and [docs/BANK-SPEC-COVERAGE.md](docs/BANK-SPEC-COVERAGE.md). Keep your existing MERN .env and database; do not repeat setup or bootstrap. The orange workspace UI is retained.


**Release 1.3.0:** categorized workspaces and universal-search improvements. Read [docs/WORKSPACES-AND-SEARCH.md](docs/WORKSPACES-AND-SEARCH.md) for navigation and a data-preserving upgrade.


**Already using MERN with existing data?** Follow [docs/UPGRADE.md](docs/UPGRADE.md). Keep your current database and settings; do not repeat setup or bootstrap.

Release 1.2.0 adds shared grid controls. Read [docs/GRID-GUIDE.md](docs/GRID-GUIDE.md) and [the Lakrasa review](docs/LAKRASA-REQUIREMENTS-REVIEW.md). Manufacturing costing and invoice-linked GIN dispatch still require implementation.


React + TypeScript frontend, Express/Node.js backend, MongoDB transactional accounting and inventory engine. No Java or MySQL process is required to run this project.

Read **START-HERE.md** for setup, **docs/OPERATING-GUIDE.md** for the new workflows and **docs/COVERAGE.md** for implementation boundaries. This is an expanded implementation, not an assertion that every original Spring Boot screen, endpoint and financial-statement layout is identical.

## Start on your Mac

Install Node.js 22, extract into a new folder, then open Terminal in that folder:

```bash
npm ci
npm run setup
```

The setup wizard asks for your own MongoDB connection URI, a new database name and administrator email. It generates your JWT secret and administrator password and writes a private `.env`. It refuses to overwrite an existing `.env`.

```bash
npm run bootstrap
npm run dev
```

In a second Terminal in the same folder:

```bash
npm run frontend
```

Open **http://localhost:5173** and use the email/password printed by setup. Keep both Terminals open. Alternatively, after setup/bootstrap use `npm run build` followed by `npm start` and open **http://localhost:8080** for the built frontend and backend together.

## Modules

- Authentication, company settings, branches, users, permissions, sequential approvals and audit history.
- AR/AP invoices and bills, partial credits and physical returns, refunds, credit applications, customer/supplier advances, withholding, receipts/payments and payment plans.
- Quotes/orders, partial sales deliveries, goods receipts, GRNI and linked invoices/bills without duplicate stock posting.
- FIFO/WAC inventory, lot/serial allocations, expiry protection, barcode masters, stock count approval, quantity/value adjustments and transfers.
- POS register sessions, mixed tenders, returns/refunds and cash closing.
- Banking, CSV statement import, duplicate protection, automatic matching, reviewable candidates, unmatching, reconciliation, reversals and linked supplier-payment cheques.
- GL, fiscal periods, recurring journals, deferrals, dated FX rates, foreign-currency trade settlements, revaluation, budgets, cost centers and year-end closing.
- Fixed assets, existing-acquisition journal links, straight-line/reducing-balance depreciation, transfers and disposal.
- RFQs, quote revisions, independent award approval, purchase requisitions and supplier prices.
- Repair intake, customer approval, stock reservations, costed parts/labour, unused-part returns, independent QC, invoicing, paid handover and warranty claims.
- Universal search; record filtering, sorting, Excel/PDF export; invoice printing; operational reports and the original 53 report definitions.

## Validation and deployment

`npm test` runs the real MongoDB replica-set integration suite. `npm run test:model` is a separate explicitly labelled test double. `npm run test:browser:install` installs Chromium; `npm run test:browser` builds and exercises the browser UI against that test double. See docs/VALIDATION.md for actual results and limits.

Vercel configuration is included. Bootstrap your new Atlas database locally first; configure **MONGODB_URI**, **MONGODB_DB** and **JWT_SECRET** as server environment variables in Vercel. Never commit `.env`. This package does not deploy to your account automatically.

Your original project, SQL backup, Docker Compose configuration and MySQL volume are not edited or deleted. Existing MySQL records are not automatically migrated into MongoDB.
