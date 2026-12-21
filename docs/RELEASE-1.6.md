# KRUXUS 1.6.0 — release notes, upgrade and user guide

Release 1.6.0 implements the items in **Kruxus Adjustments to be done** and the first-stage process in the **Lakrasa ERP Implementation Map**. Your existing MongoDB data is kept. Posted journals, documents and stock are never rewritten.

## 1. Upgrade the existing deployment (keep your data)

1. From your current 1.5 folder run `npm run backup`. Keep the backup and `.env` private.
2. Extract 1.6 into a **new folder**. Copy your existing `.env` into it. Keep the same `MONGODB_URI`, `MONGODB_DB` and `JWT_SECRET`.
3. Run `npm ci`, then run `npm run migrate`. For every company, the migration:
   - verifies the indexes;
   - adds the new accounts and sub-accounts: 1210 RM, 1220 packing, 1230 FG, 1240 WIP and 1250 high-value (all under 1200), plus 4100 sales returns, 4900 other income, 6300–6700 expense lines, 2500 tax payable, 2600 long-term borrowings and 1010 petty cash;
   - assigns a statement line to every standard account;
   - adds the units of measure KG, G, PACK, PCS, BOX, UNIT, L and ML;
   - adds currencies, with LKR as the default;
   - adds the stores RM, WIP, FG and HV (high-value);
   - adds the control settings.

   The migration is safe to repeat. If you skip it, the first administrator who signs in runs the same upgrade automatically.
4. Run `npm run dev`, then run `npm run frontend` in a second terminal. Alternatively, redeploy the folder to your existing Vercel project and keep its environment variables.
5. Do **not** run setup, bootstrap or demo against your existing database.

**Sales stock mode.** If a company had no sales invoices when it was upgraded, it uses the Lakrasa process: the **invoice books revenue and the GIN deducts stock and posts cost of sales**. A company that already had invoices keeps "stock on invoice" so that its history stays consistent. You can switch modes in **Administration › Control settings**.

## 2. What changed: the adjustments list

| Adjustment requested | What 1.6 does | Where |
|---|---|---|
| One universal search at the top; remove the lower search segment | The header search box shows matching records, screens and reports as you type. You can use the arrow keys, press Enter to choose, or open *See all results*. The second search form and the rail link are gone. | Top bar |
| Divide everything into segments; clicking a segment shows its screens and reports | Each rail entry opens a segment page with key figures, transaction tiles, profiles, inquiries and the reports for that area. The segments are Receivables (AR), Payables (AP), Sales, Purchasing, Inventory, Production, Finance, Banking, Tax and Reports & dashboards. | Left rail |
| Acumatica-style filtering | Clicking a column header opens a menu under it with sort options, a condition and value box that filters as you type, and a value checklist with *Select all*. There is no Apply step. Filtered columns are marked, and filter chips still show above the grid. | Every grid |
| Delete customers (special authority) | Administrators, or users with the new **Delete masters** permission, can delete customers, suppliers, items, stores, units of measure, currencies, price lists and accounts. Records with posted history are protected; mark those inactive instead. Each deletion is written to the audit log. | Row action *Delete* |
| *Invoices and bills* → **Invoices (AR)** and **Bills (AP)** | AR and AP now have separate screens: invoices, cash sales, receipts, credit memos, prepayments and applications for AR, and bills, bill-from-GRN, payments, debit memos, prepayments and applications for AP. The old combined screens remain under *All screens* as "legacy". | Receivables / Payables |
| Customer and supplier processing is slow | Workspace data now loads in parallel, and the audit log is capped at the latest 500 entries per load. After a save the screen refreshes in the background, so the form closes immediately. | — |
| Cash sale in AR | **Cash sales (AR)** creates the invoice (`CS-000001`) and its receipt in one step and dispatches the stock at once. | Receivables |
| Currency default LKR, as a dropdown | Every currency field is a dropdown from the Currencies master and defaults to the company currency (LKR). A customer or supplier currency fills in automatically. | Documents, parties |
| Weight / unit of measure must be defined | There is a Units of measure master (KG, G, PACK…, each with a conversion factor). The item stock unit, purchase unit and pack weight unit must be defined units. Invoice lines show the unit. | Inventory |
| Invoice numbering in order | Each document type has its own gap-free series: INV, DM, CS, BILL, CADJ, CM, DADJ, RCPT, PAY, PRE, SPRE, PO, SO, QT, PR, GRN, DN, GIN, PB and APP, each running `-000001, -000002…`. A number is only used when the save succeeds. | All documents |
| Invoice amount in the GI | The invoice and bill inquiries show customer, type, net amount, tax, amount, balance and dispatch status. Receipt, memo, GRN, GIN and batch lists show their amounts too. | Inquiry grids |
| AR and AP always separate | The ledgers, screens, number series and permissions are split. Applications are AR-only or AP-only. | — |
| Credit memos and debit memos, AR and AP, with a process to follow through | **AR:** a credit memo against an invoice, by quantity (return to stock or damaged write-off) or by amount only (price allowance), and a debit memo (`DM-`) for extra charges. **AP:** a debit memo against a bill (supplier credit) and a credit adjustment (`CADJ-`). Unused credits are applied to open documents in *Apply credits & prepayments*, or refunded. | AR / AP |
| P&L as a report | Financial statements show a P&L by function (revenue → gross profit → operating profit → profit before tax → profit), a classified balance sheet and a trial balance in statement layout. Each has comparatives, collapsible sub-accounts, GL drill-down, and Excel, PDF and print output. | Finance › Financial statements |
| Sub-accounts in the GL (e.g. inventory → chilli) | Any account can have a parent. Sub-accounts roll up into the parent on every statement and in the GL drill-down. To track chilli on its own, create *1210-01 Inventory – Chilli* under 1210 and choose it as the item's inventory account. | Chart of accounts |
| Item creation with all required fields | The item form covers class (RM / packing / FG / trading / consumable / service), category, description, stock and purchase units, pack weight and unit, batch tracking, shelf life, high-value flag, sales and purchase price, reorder level, default store, supplier, tax and GL accounts. Finished goods must have a pack weight. Inventory accounts default by class. | Inventory › Items |
| AR allocation not working; cover every AR/AP entry incl. prepayments | The receipt and payment screen lists open documents with an *Auto-allocate oldest first* button and live Received / Allocated / Unapplied totals. Any unapplied amount becomes a prepayment (`PRE-` / `SPRE-`), which you apply later. Cash on hand no longer asks for a bank reference. | Receipts (AR), Payments (AP) |

## 3. What changed: the Lakrasa process

**Procure to pay.** Raise a purchase requisition (`PR-`) and get it approved. Approval follows a value limit: up to the limit, a user with Purchases approval can approve; above it, only an administrator (director) can. Approving a requisition creates the PO in one click (*Order*). A PO above the limit needs an administrator to confirm it. The **GRN** records net kg from the scale and gets an automatic lot number (`GRN-000005-1`, with expiry from the shelf life). A partial delivery leaves the PO open; *Short-close* ends the balance with a reason. The GRN posts **Dr Inventory RM / Cr GRNI**. **Bill from GRN** fills the bill as GRN kg × PO price; you enter the supplier invoice number and date, and posting gives **Dr GRNI / Cr AP**.

**Production.** A **production batch** (`PB-`) covers grinding and packing.
- *Issue* moves the raw material from the RM store to WIP, oldest lot first: **Dr WIP / Cr Inventory RM**.
- *Complete* records the packs produced, the weighed wastage kg and the packing material used. The batch calculates output kg, unaccounted kg, yield % and wastage %. If the weights do not add up, a supervisor reason is required. Completion posts **Dr Inventory FG / Cr WIP, Cr Inventory packing**. FG cost is RM cost plus packing cost, so wastage is already in the FG cost. The finished goods carry the batch number and expiry date into the FG store.

**Order to cash.** On a sales invoice, the price comes from the **approved price list** for the customer's price category (prices go DRAFT → APPROVED by a second user, with supersession). The credit limit check either blocks or warns. Blocking can be overridden by a user with Sales approval, and the override is logged. Stores raise the **GIN** (`GIN-`) from the invoice. It picks the oldest-expiry batch first, deducts the FG store, posts **Dr COGS / Cr Inventory FG**, and prints the delivery note. **Receipts** are matched to invoices. **Returns** use a credit memo: the goods go back to the FG store, or are written off if damaged.

**Controls.**
- Approvals apply only where money is committed: PO and requisition limits, stock count posting by a second user, credit-limit override and price-list approval.
- High-value items can only be held in the High-value store (gram unit), and manual adjustments to them need Inventory approval.
- Every master deletion, override and price approval is audited.

**Month-end close** runs the five checks before you lock the period: unbilled GRNs, invoiced-not-dispatched, open batches, stock count vs book (including inventory GL agreement) and bank reconciliation, plus unposted drafts.

## 4. Reports and dashboards

- **Management dashboard:** today's and month-to-date sales and gross profit, receivables and overdue, payables due, cash, stock value, FG older than 60 days, wastage % this month, invoiced-not-dispatched, unbilled GRNs, a 12-month sales and GP trend, stock value by store, top 10 customers and suppliers, and the most overdue invoices.
- **Stock dashboard:** value by store and by item class, FG ageing, low stock, expiring batches, top items, monthly in/out and high-value stock.
- **Business reports:** stock balance by store, inventory valuation vs GL, FG ageing, stock movement ledger, batch report, wastage summary, top suppliers, RM price trend, open POs, GRNI, top customers, sales by item / category / rep, gross margin by SKU and customer, invoiced not dispatched, customer ageing, and high-value count variance with the audit log. Each one is a filterable grid with Excel and PDF export.
- **Financial statements:** P&L, balance sheet and trial balance, with presets including the April–March fiscal year to date, and comparison with the previous period, the same period last year, or month by month.

## 5. Verification done for this release

- `npm run test:model`: 108 API tests pass. These are the 99 earlier tests plus a new end-to-end Lakrasa flow test (`test/erp-flow.test.js`). The new test checks numbering, PR→PO→GRN→bill, the batch maths from the implementation map (15 kg → 40 × 250 g, 5 kg wastage = 66.7 % yield, LKR 400 per pack), GIN FEFO, receipts with prepayments, memos, applications, balanced statements, inventory agreeing with GL, the month-end checks and protected deletion.
- `npm run build`: the TypeScript check and production build pass.
- `node test/browser.mjs` drives the built app in Chrome. It covers the automatic upgrade, the dashboard, segment hubs, the top search, the live column filter, receipt auto-allocation, the statements with GL drill-down, the stock dashboard, production, GIN, bill-from-GRN, reports, month-end and the item form, and found no browser errors. The screenshots are in `test-output/`.
- The tests ran against the in-memory test double. A real MongoDB server could not be downloaded in the build environment, so **run `npm test` against your Atlas test database** (`KRUXUS_TEST_MONGODB_URI`) before go-live. Follow the plan's advice too: test with real batches, then run one month in parallel.

## 6. Open questions to settle with Lakrasa (defaults used)

- **High-value spices:** tick *High-value item* on those items. Defaults: gram unit, HV store.
- **PO approval limit:** default LKR 500,000. Change it in Control settings.
- **Price-list approver:** any user with Sales approval, other than the person who entered the price.
- **Credit limit block or warning:** default is block with an approval override.
