# Start KRUXUS MERN

**Current release: 1.8.0.** Projects & Job Financial Management (admin-activated): jobs and sub-jobs, versioned budgets with control, commitments, IOUs, timesheets, material issues, overhead allocation, milestone billing, live job P&L with ETC/EAC, closure checklist, PM/Finance/Management dashboards, 14 project reports, and a team access guide. Read [docs/RELEASE-1.8.md](docs/RELEASE-1.8.md). Earlier: [1.7](docs/RELEASE-1.7.md) — sequence numbering, IRD tax invoices, document screens, SO → invoice, simple bank reconciliation, business profiles.

**Release 1.6.0:** Full AR/AP separation, Lakrasa procure-make-sell flow (PR → PO → GRN → bill, production batches, invoice → GIN), standard financial statements, dashboards, single top search, segment hubs and Acumatica-style filters. Read [docs/RELEASE-1.6.md](docs/RELEASE-1.6.md) first and run `npm run migrate` on your existing database.

**Release 1.5.0:** Four-phase bank reconciliation update. Read [docs/BANK-RECONCILIATION-GUIDE.md](docs/BANK-RECONCILIATION-GUIDE.md) and [docs/BANK-SPEC-COVERAGE.md](docs/BANK-SPEC-COVERAGE.md). Keep your existing MERN .env and database; do not repeat setup or bootstrap. The orange workspace UI is retained.


**Release 1.3.0:** categorized workspaces and universal-search improvements. Read [docs/WORKSPACES-AND-SEARCH.md](docs/WORKSPACES-AND-SEARCH.md) for navigation and a data-preserving upgrade.


**Already using MERN with existing data?** Follow [docs/UPGRADE.md](docs/UPGRADE.md). Keep your current database and settings; do not repeat setup or bootstrap.

Release 1.2.0 adds shared grid controls. Read [docs/GRID-GUIDE.md](docs/GRID-GUIDE.md) and [the Lakrasa review](docs/LAKRASA-REQUIREMENTS-REVIEW.md). Manufacturing costing and invoice-linked GIN dispatch still require implementation.


## Easiest setup on your Mac

1. Extract this ZIP into a new folder. Keep your old project and MySQL backup.
2. Install Node.js 22. Open Terminal, type `cd `, drag this new project folder into Terminal, then press Return.
3. Run `npm ci`, then `npm run setup`. Paste your own Atlas URI, choose a new database and enter your admin email. The wizard generates the secret/password and prints your login. Keep that password private.
4. Run `npm run bootstrap` once for the new database, then `npm run dev`.
5. Open a second Terminal in the same folder and run `npm run frontend`.
6. Open http://localhost:5173. After login use **docs/OPERATING-GUIDE.md**.

If you prefer manual .env setup, use the detailed instructions below instead of the wizard. Do not run `cp .env.example .env` after the wizard because that would overwrite its settings.


## 1 Keep your old project safe

Extract this ZIP into a NEW folder such as `kruxus-mern`. Do not copy it over `kruxus 6`. Do not run the earlier APPLY-TO-EXISTING.sh script. This rebuild uses MongoDB and cannot directly open your MySQL database. Keep your original project, .env, Docker volume and SQL backup.

This edition starts with a fresh MongoDB test database. Existing customers, transactions and balances are not automatically migrated. Read docs/COVERAGE.md for differences before using business records.

## 2 Create a MongoDB Atlas free database

1. Create or sign in to your MongoDB Atlas account.
2. Create a project, then choose the **Free** cluster tier. Select a nearby region that is available on the free tier. Do not select a paid tier accidentally.
3. Under database access, create a database username and a strong password. This is separate from your Atlas website login. Keep the password private.
4. Give this database user read/write access to `kruxus_mern_test`. To run the isolated Atlas tests, it also needs read/write access to `kruxus_automated_test` and permission to reset that test database. A dedicated developer/test account can be used for these checks.
5. Under network access, allow your current Mac IP. For Vercel's dynamic outbound addresses on a free demonstration setup you may need `0.0.0.0/0` with strong credentials. Review and narrow access when moving to production.
6. Choose Connect → Drivers → Node.js and copy the `mongodb+srv://...` connection string. Replace its password placeholder with your actual database-user password. Special characters in a URI password must be percent-encoded; use a password manager or MongoDB's generated example correctly. Do not post this URI publicly.

Official instructions: https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/

## 3 Open the project in Terminal

Install Node.js 22 if needed. Open Terminal, type `cd `, drag the extracted `kruxus-mern` folder into Terminal, then press Return. Check:

```bash
node --version
npm --version
npm ci
cp .env.example .env
```

Open `.env` in VS Code. Set:

```text
MONGODB_URI=your-own-atlas-connection-string
MONGODB_DB=kruxus_mern_test
JWT_SECRET=your-new-random-secret
BOOTSTRAP_EMAIL=your-email@example.com
BOOTSTRAP_PASSWORD=your-new-long-password
PORT=8080
```

Generate JWT_SECRET in Terminal:

```bash
openssl rand -hex 32
```

Use the generated value as JWT_SECRET. Choose a bootstrap password of at least 12 characters. Do not reuse secrets shared in earlier chats. Never put MONGODB_URI or JWT_SECRET in frontend variables such as VITE_*.

## 4 Initialize once and run locally

From the project folder:

```bash
npm run bootstrap
```

Wait for confirmation that the test database was initialized. This creates your administrator, a test company, standard GL accounts and a MAIN warehouse. It does not create periods or business transactions.

Then start the API:

```bash
npm run dev
```

Keep that Terminal open. Open a second Terminal in the same project folder and run:

```bash
npm run frontend
```

Stop your old frontend Terminal with Control+C before starting this one, so both projects do not compete for port 5173. Verify http://localhost:8080/api/v1/health reports `stack: MERN`.

Open http://localhost:5173. Sign in using BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD from your local `.env`.

If port 8080 is occupied by your old Spring Boot backend, stop ONLY its backend container from the old project with `docker compose stop backend`. Do not remove MySQL or its volume. Alternatively change PORT and the Vite proxy target together. The MERN application does not need Docker.

## 5 Set up after login

1. Confirm the company in the top bar.
2. Open Fiscal periods. Create an open period covering your test dates, for example code `2026`, name `2026`, start `2026-01-01`, end `2026-12-31`.
3. Review Chart of accounts. Standard accounts already exist. Cash GL accounts must be debit-normal assets. Keep AR, AP and inventory control accounts separate.
4. Create customer and supplier masters. Their default AR/AP control accounts are preselected. Set terms and credit limits as needed. A blank customer credit limit means no limit; zero blocks credit sales.
5. Create items. Choose STOCK or SERVICE, WAC or FIFO, unit and selling price. Review stock, COGS, sales and expense account defaults. Item type/costing become immutable on an existing item; inventory GL cannot change after stock movements.
6. Add tax rates only when needed. A rate of 18% is `1800` basis points. Choose inclusive/exclusive pricing and the correct input/output GL accounts.
7. Review the MAIN warehouse. Add other warehouses before transfers.
8. Open Users and permissions and create a separate reviewer account. STAFF needs explicit Read/Write/Approve grants for each module. REPORTS grants access to company financial reports; CONTROLS grants access to controls/audit pages. POS checkout also needs SALES write permission.
9. Configure approval policies if you want independent approval enforced. A policy applies to all saved records of that entity type. Approver IDs are numeric IDs shown in the Users list. Requesters, creators and editors cannot be approvers on that record. Approvers need CONTROLS Approve permission and company membership.

Policies are optional until configured. Do not interpret administrator access as bypassing an active approval policy.

## 6 A complete practice exercise

Use no tax for this first exercise. All amounts below are major currency units, such as LKR.

1. Create a STOCK item costing by FIFO with a selling price of 1,500.
2. In Opening and adjustments, enter 10 units, total value 10,000, MAIN warehouse, opening checked, Capital offset and a clear reason. This posts opening inventory against equity.
3. In Manual journals, create opening cash: debit Cash 20,000 and credit Capital 20,000. Save the draft, request approval if a JOURNAL policy is configured, then Post its row.
4. Create an AP_BILL for your supplier: 5 units at 1,000, with a unique supplier invoice reference and the correct warehouse/date. Save, approve if required, then Post. Stock is now 15 units valued at 15,000 and AP is 5,000.
5. Create an AP_PAYMENT. Choose the supplier, Cash GL and date. Allocate 2,000 to that bill. Save posts the payment. AP becomes 3,000; cash becomes 18,000.
6. Create an AR_INVOICE: customer, dates, MAIN warehouse, 2 units at 1,500. Save, approve if required, then Post. Stock becomes 13 units valued at 13,000; AR becomes 3,000; gross profit is 1,000.
7. Create an AR_RECEIPT. Allocate 1,000 to the invoice using Cash. AR becomes 2,000 and cash becomes 19,000.
8. Generate Trial balance, Profit/loss, Balance sheet, Stock valuation and Reconciliation at or after these posting dates. Trial balance must balance, stock must be 13,000, AR 2,000 and AP 3,000. Assets 34,000 equal liabilities 3,000 plus equity/profit 31,000.

Use dates in an open period. Stock movements must be entered in date order; this edition rejects backdated stock changes that would require recosting.

## 7 Search export and edit

- Use Search all records in the top bar. Results are scoped to your company and permissions. Search identifies records by their codes, names, numbers, references, notes and status, rather than searching every embedded line.
- Each list has local search, column contains filters and clickable sort headings. Filters combine. Reset restores the loaded list.
- Export Excel downloads the current filtered/sorted rows as `.xlsx`. Export all includes all loaded rows. Universal search loads 100 results at a time; use Load more before exporting a larger result set.
- Export PDF exports the current table rows. Report summary figures above the table are displayed separately; these files are not statutory statement templates.
- Edit opens an existing master or draft. Saving checks its version. A changed or posted draft is rejected rather than overwriting someone else's work.
- Posted invoices/bills cannot be directly edited. A fully outstanding document can be reversed in full. Reverse allocated settlements first. Use Credits and returns for partial credits/physical returns, then Apply or Refund any unused credit. See the operating guide for the controlled workflow.
- Stock quantities/costs are changed through posting, adjustments and transfers, not by editing balance rows.

## 8 Orders RFQs repairs and schedules

Sales quotation/order: create → confirm/approve → convert. Quotations convert to sales-order drafts. Sales/purchase orders convert to invoice/bill drafts. Conversion itself does not move stock; posting the resulting document does. For separate partial delivery/GRN and GRNI use Deliveries and goods receipts; its linked invoice/bill does not duplicate stock.

Supplier RFQ: invite at least three supplier IDs; add item quantities; save; Issue. Create supplier quotation revisions using the exact same items/quantities, valid-until date, warranty and payment terms. A new revision supersedes that supplier's prior active quote. Select an active valid quote on the RFQ, with justification, to create a linked purchase-order draft. Use an ORDER approval policy for independent review before confirmation. Copied procurement POs cannot be edited through the normal order editor.

Repairs: intake → diagnosis → quote → record customer acceptance → issue parts/record labour → independent quality check → invoice → collect the full balance in Receipts → handover. Actions use dedicated forms and record selections. Parts consume FIFO/WAC stock and move cost into repair WIP; invoicing recognizes repair COGS. A different user must do QC. Warranty start/months are recorded at handover. Repair stock reservations, unused-part returns and warranty claim review are available in the expanded workflow; see the operating guide.

Recurring journals: create a balanced template, next date and memo, then Run for each month. Deferred recognition: create an expense or revenue schedule with the balance-sheet, recognition and offset GL accounts. Creation posts its setup journal; Recognize posts each monthly installment. The final installment absorbs rounding. These are manual actions, not background cron jobs. Do not repeat an existing opening balance in a deferral setup.

Fixed assets: create a category and asset with a clean offset, cost, salvage and life. Capitalize once, then Depreciate once per month. The method is straight-line; disposals, accelerated methods and asset transfers are not yet included.

## 9 Banking and month end

Create a bank master linked to a cash-enabled GL account. Bank movements save drafts for deposits, withdrawals or transfers. Post after independent approval where a BANK policy exists. Use AR/AP settlements for customer/supplier money.

Enter statement lines with either a debit (outflow) or credit (inflow). Match ledger asks for journal ID and zero-based line index. View the posted journal to identify the bank line. Amount and direction must match exactly, and a ledger line cannot be used twice. Bank statement debits correspond to cash GL credits.

Prepare a bank reconciliation using its date and signed statement closing balance. All entered statement lines through that date must be matched and the ledger balance must agree. Request approval if configured, then Complete. Completion rechecks balances. Completed dates block new statement/cash ledger changes. An administrator can reopen with a reason; reopening is audited.

Run AR/AP reconciliation and investigate every non-zero difference before closing a period. Post or void draft documents for the period, then Close it. Administrator reopening is audited. Year-end retained-earnings closing is not automated in this edition.

## 10 Deploy the same project on Vercel

1. Run `npm run build` locally and resolve any errors.
2. Initialize your Atlas database with `npm run bootstrap` locally. Never deploy a public bootstrap endpoint.
3. Put this project in a private GitHub repository. Commit source and package-lock.json, but exclude `.env`, node_modules, backups and test-output.
4. Import that repository into Vercel. Set the root directory to the folder containing this package.json and vercel.json. If this is the whole repository, use the repository root. The included legacy builds/routes configuration builds the static React app and routes `/api/...` to Express.
5. Add **server-only** environment variables to Vercel: MONGODB_URI, MONGODB_DB and JWT_SECRET. Use the same database and JWT secret as your intended test setup. BOOTSTRAP_EMAIL/PASSWORD are needed for local initialization, not public runtime configuration.
6. Deploy. Test `/api/v1/health` on the resulting HTTPS URL, then open the root URL and log in. If you see database errors, check Atlas network access, username/password, URI encoding and Vercel environment settings; redeploy after changing variables.
7. On your Mac and a phone using mobile data, repeat the practice sale, receipt and report checks with new test records. Verify that refreshing and a later deployment retain data in Atlas.

Vercel Hobby is for eligible personal/non-commercial testing. Purchase an appropriate plan before operating this for business. Free Atlas storage, operations, connection and inactivity limits still apply. No deployment has been performed into your account by this ZIP.

Official Express deployment reference: https://vercel.com/docs/frameworks/backend/express

## 11 Verify against your real Atlas database

The build environment passed the application model and browser tests, but could not run a local MongoDB process or complete the external Atlas connection. A test double passing does not prove MongoDB transactions or a live Vercel deployment.

From your project folder, run:

```bash
npm run test:atlas -- --reset-test-database
```

This uses your `.env` URI but resets ONLY a separate database named `kruxus_automated_test`. It does not reset `kruxus_mern_test`. Run it only when you have no valuable data in `kruxus_automated_test`. The test database user must be allowed to read, write and reset that database. Use a local MongoDB replica set with `npm test` if you prefer isolated local integration tests.

For model tests only:

```bash
npm run test:model
```

For browser tests using an explicit in-memory test double:

```bash
npx playwright install chromium
npm run test:browser
```

These never fall back to a test double in your normal running application. Production uses MongoDB or returns an error.

## 12 Backups and shutdown

From the project folder with the intended `.env`:

```bash
npm run backup
```

The backup is written under backups/ and contains business data and password hashes. Keep it private and copy it off the Mac. This is an application export, not a replacement for a tested managed backup/restore strategy. No automatic restore or MySQL import is included.

For local development, stop both Terminal processes with Control+C. Your Atlas records remain in MongoDB. Keep the same MONGODB_DB when restarting. To run the production React build locally through the API server, use `npm run build` followed by `npm start`, then open http://localhost:8080.


## Expanded workflows and validation

Read docs/OPERATING-GUIDE.md for partial credits/returns/refunds, advances, deliveries/GRNI, POS sessions/tenders/returns, tracked stock, payment plans/cheques, FX, procurement awards and repair reservations/warranty. Read docs/COVERAGE.md for the precise remaining parity boundaries.

`npm test` runs a real local MongoDB 7.0.24 replica-set suite; `npm run test:model` uses an explicitly labelled model. Browser testing requires `npm run test:browser:install` followed by `npm run test:browser`. Atlas tests reset only `kruxus_automated_test` when explicitly requested; never use a live database for tests.
