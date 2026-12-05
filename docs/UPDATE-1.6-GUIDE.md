# KRUXUS 1.6 — upgrade and operating guide

This update implements the requested AR/AP navigation, search, filtering, master-data and financial-entry changes. It preserves existing MongoDB business records. The production entry point enables stricter browser security; production acceptance still requires your actual deployment and business-data review described in PRODUCTION-READINESS.md.

## Upgrade your existing MERN installation

1. Open Terminal in your CURRENT working MERN folder and run `npm run backup`. Keep the resulting backup and private `.env` outside the source folder/ZIP. Confirm the backup command succeeded.
2. Stop the current backend and frontend with Control+C in their Terminal windows.
3. Extract the new ZIP into a NEW directory. Keep the old source directory. Copy your existing MERN `.env` into the extracted `kruxus-mern` directory. Keep the same MONGODB_URI, MONGODB_DB (your existing `erp`) and JWT_SECRET. Do not use the earlier MySQL `.env`.
4. Open Terminal. Type `cd ` with a space, drag the new extracted `kruxus-mern` folder into Terminal, then press Return.
5. Run these commands one at a time:

```bash
npm ci
npm run migrate
npm run dev
```

6. Open a second Terminal in that same folder and run `npm run frontend`.
7. Open http://localhost:5173. Check the visible KRUXUS 1.6.0 label, then sign in. Compare your trial balance, bank, AR/AP and stock balances before new entries.

Do not repeat setup, bootstrap, demo or restore for this upgrade. Migration version 5 verifies/adds indexes and a schema marker. It does not renumber existing invoices, reseed users, change old journals or rewrite stock. New invoice/bill sequences initialize lazily above the highest compatible existing number. Saved customer/supplier views are retained. The new AR/AP pages have their own saved-view scopes; legacy shared-page views are not silently copied to both sides.

Expect to sign in once after updating. New browser sessions use an HTTP-only cookie instead of storing a JWT in local storage. Existing API clients can continue using bearer tokens. Logging out invalidates that user's existing tokens/sessions; use separate named accounts for staff.

## Update Vercel

Run the backup and migration first from your Mac. Deploy the new source to your existing Vercel project and keep its MongoDB URI, database name, JWT secret and optional cron/email settings. Do not upload `.env` or backups. Keep Node 22.x and the existing Vercel build configuration. HTTPS is required for production cookies. After deployment, check the 1.6.0 label, sign in, open an old invoice, inspect balances and test one reviewed entry in a separate test company/database before normal use.

For local development use the two commands above. For a built local preview use `npm run build` then `npm run preview`. `npm start` is the production entry point, intended behind HTTPS with production environment settings, and should not replace the development commands casually. If a trusted reverse proxy changes the request host, set APP_ORIGIN to the exact public origin, e.g. `https://your-project.vercel.app`; do not use a wildcard.

## Navigation and search

Use the single search box in the top bar. Type at least two characters for automatic search, or press Enter. Search covers authorized company records and offers matching screen links. Results occupy the main work area; there is no second search input or Universal Search workspace entry.

Click a workspace on the left to open its transaction/profile/report sections. Receivables and Payables now have distinct entry points:

| Receivables | Payables |
|---|---|
| Invoices (AR) | Bills (AP) |
| Receipts (AR) | Payments (AP) |
| Cash sales (AR) | Supplier payment plans |
| Credit memos (AR) | Credit memos (AP) |
| Debit memos (AR) | Debit memos (AP) |
| Credit applications (AR) | Debit applications (AP) |
| Prepayments (AR) | Prepayments (AP) |
| Foreign receipts (AR) | Foreign payments (AP) |
| Receivables reports | Payables reports |

Inventory, Finance, Banking, Tax, Sales and Purchasing have related report catalogs. POS has its daily report entry point. Record permissions still apply; a report requires Reports read access.

## Acumatica-style grid use

Click a column heading to open a small sort/filter panel beside that column. Choose a condition and value, then Apply. The grid remains visible. Escape or clicking outside closes it. You can also use the quick filter row, nested AND/OR filters, saved personal/shared views, multiple sort priorities, column selection and pagination.

Customer/supplier grids fetch matching pages from the server; exports fetch all matching records, not only the visible page. Use Export Excel or Export PDF. Export All remains a separate explicit choice where offered. A single export is capped at 20,000 rows; narrow the filters for larger lists. The server currently bounds a master grid at 50,000 records. The grid engine evaluates filters on the server after bounded reads; this is not yet a database aggregation engine for millions of records. Other operational lists still use company datasets.

Customer/supplier selectors include a Find input. Search by code, name, email or phone instead of scrolling a large dropdown. Compact workspace loading initially includes only 100 party lookup records; remote search can retrieve parties beyond those 100. Existing financial documents are not limited to that lookup page.

## Customers and supplier deletion

Administrators can delete unused parties. To delegate this, open Administration → Users and permissions, edit the user, and give the relevant SALES or PURCHASES Read/Write permissions plus Delete unused parties. Other modules do not acquire deletion rights from this flag.

Use Delete on the party list and enter a reason. A party with related documents or transactions cannot be deleted: make it inactive instead. Deletion leaves an audited tombstone, hides the record and reserves its code; it does not erase financial history. Ordinary Write permission is insufficient.

## Currency, weight and item setup

LKR is available by default; transaction currency dropdowns include the company currency and configured exchange-rate currencies. Configure a dated rate before creating a foreign-currency transaction. Company base currency remains immutable once created, protecting existing accounting.

Under Inventory → Units of measure, define a code, name and dimension (Weight, Quantity, Volume, Length or Packaging). Standard UNIT/KG/G/L/ML/M/BOX/PACK codes are also accepted. Create the item with its base UOM, item type, costing method, GL accounts, tax/tracking settings as needed and selling price. A stock item's movement unit cannot change after stock activity. Existing legacy UOM text remains readable; define matching codes before using them on new items.

Quantities can have up to four decimal places. The UOM appears next to line quantity. An item's quantity is always expressed in its defined base unit. Automatic kg/g, pack/unit or other conversion matrices are not included; enter a converted base quantity explicitly. Stock and service items have different accounting requirements; the form supplies company account defaults, which you must review.

## GL subaccounts

Under Finance → GL subaccounts, create a code such as CHILLI and its description. Choose it as the item's Default GL subaccount or on a financial/journal line. New invoice revenue, inventory/COGS and adjustment postings carry the dimension; the GL report exposes it for filtering. New stock-movement records also identify the item's default subaccount/UOM.

This is a single GL dimension, not Acumatica's multi-segment subaccount-mask engine. Existing journals are not automatically reclassified. Branches and cost centres remain separate dimensions. Some specialist legacy posting paths do not populate every dimension automatically; review their journals before category-level reporting. Use controlled reclassification journals when historical balances need restructuring.

## Invoices and bills

Create and save in the corresponding AR or AP workspace, then post after review/approval. New numbers use separate monotonic INV and BILL sequences; old numbers stay unchanged. Drafts and voided documents retain their numbers for audit, so the system does not promise a legally gapless posted-only sequence.

The inquiry grid includes total, outstanding and paid/applied amounts. Foreign-currency documents also retain native-currency totals. Posting locks direct financial edits; correct posted records through the appropriate memo or reversal workflow.

## Receipts and payments: allocations and excess amounts

1. Post the invoice/bill first.
2. Open Receipts (AR) or Payments (AP), create a record and select the customer/supplier and cash/bank account.
3. Enter each invoice/bill allocation, or click Allocate outstanding balances. Check the displayed original total, outstanding amount and allocation summary.
4. Leave Receipt/payment total blank to use the allocation sum. Alternatively enter the complete receipt/payment total.
5. If the entered total exceeds allocations, the remainder becomes an unapplied prepayment. With no allocations and a positive total, the complete amount is unapplied.
6. Supply the required payment method/reference and save. Outgoing transfer references are generated. The system posts the bank movement once and separates AR/AP control and advance-control balances.
7. Later, use Apply unapplied balance on that receipt/payment, choose an eligible document and amount, then save. The remainder stays available. You can also work from the corresponding Prepayments workspace, which supports application/refund.

Allocations require the same company, party and AR/AP side, a posted outstanding document, a valid date and an amount within its balance. Over-allocation is blocked and the whole request rolls back. Withholding must be below the allocated invoice/bill amount. A receipt whose attached advance has subsequent use cannot be reversed as if it were unused.

Use Foreign receipts/payments for foreign documents. Normal base-currency receipts do not offer foreign documents. Native-currency advance/credit wallets and arbitrary cross-currency advance applications are not implemented; such combinations fail explicitly instead of silently converting them.

## Cash sales in AR

Open Receivables → Cash sales (AR). Choose the customer, item/service lines, cash/card-clearing GL and reference, then Complete cash sale. Invoice, stock/COGS and its fully allocated receipt post atomically. The cash sale appears in the list; its invoice also appears in Invoices (AR). POS sessions/mixed tender workflows remain available separately.

## Credit/debit memos

| Memo | Accounting effect | Entry process |
|---|---|---|
| AR credit memo | Reduces the customer's charge; excess becomes available credit | Choose original posted invoice and line quantities |
| AR debit memo | Increases the customer amount due | Enter additional financial service/GL charges; optionally link the original invoice |
| AP debit memo | Reduces supplier liability; excess becomes available supplier credit | Choose original posted bill and line quantities |
| AP credit memo | Increases supplier liability | Enter additional financial service/GL charges; optionally link the original bill |

Save creates a draft with a distinct memo number. Review amounts, tax, reference and currency, then Post. Drafts can be edited or voided; edits invalidate prior approval. A MEMO approval policy can require an independent reviewer. A posted memo cannot be edited or posted again. Increasing memos create an outstanding linked document that can be paid through the ordinary receipt/payment allocation screen. Use an invoice/bill for extra stock quantities, not an increasing financial memo.

Decreasing memos use the existing controlled credit/return engine. Select Physical return only when goods actually move and supply original lot/serial allocations when required. Any available credit can be applied/refunded from Credit applications (AR) or Debit applications (AP). Original-invoice quantity limits still apply across multiple memos/credits. Revalued foreign credits require the appropriate FX gain/loss account. Posted memo cancellation is not an unrestricted one-click deletion: use reviewed compensating documents and the existing supported correction workflows; credit-note and advance-application reversal are still limitations.

## Profit and loss

Open Finance → Financial statements → Profit & Loss Statement, or Reports → profit-loss. Choose dates and run. The statement shows Revenue, Cost of sales, Gross profit, Operating expenses, Operating profit, Other income/expenses and Net profit/loss. Export Excel/PDF from the statement. Monthly/prior-period comparisons remain available in the catalog grid.

Review each income/expense GL's Financial category. Unclassified income defaults to Revenue; unclassified expense codes beginning with 5 default to Cost of sales, and other expenses to Operating expenses. These defaults are organizational assumptions, not a statutory certification.

## Existing bank workflows

The bank-reference/import/matching/approval features from 1.5 remain. Read BANK-RECONCILIATION-GUIDE.md for bank setup, imports, matching and independent closing. Existing bank locks still prevent conflicting backdated postings/reversals.
