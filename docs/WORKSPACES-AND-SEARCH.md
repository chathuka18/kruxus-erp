# KRUXUS 1.3.0 - Workspaces and search

## Navigation

The left rail shows Receivables, Payables, Sales, Purchasing, Inventory, Finance, Banking, Tax, Point of sale, Service & repairs, Reports & inquiries and Administration. Select a workspace to open shortcut tiles and categorized Transactions, Profiles, Processes, Inquiries and Reports. Only authorized screen links appear. The supplied Acumatica screenshots guide the interaction; KRUXUS branding is retained.

Select a link to open its existing screen. Close with the close button, Escape or backdrop. Mobile users open the rail with the menu button. All screens contains every available screen. Existing hash/bookmark URLs remain usable.

Star a screen to pin it. Favorites and Recent screens are browser-local, scoped to your user/company; clearing browser storage removes them. They are not shared between devices. Keyboard focus remains inside the open panel and returns to its trigger on close.

Shared invoice/bill, order, receipt/payment and return forms retain their existing document types. Opening Receivables does not convert an AP bill into AR: select the correct Kind when creating records. No missing manufacturing, GIN, approved pricing or HV controls are added by this UI change.

## Search

Enter a term in the header and press Enter. Header search always covers all authorized record types. Search codes, numbers, external references, names, contact details, barcodes, dates, notes, status and authorized related customer/supplier/item references. Multiple words may appear in different fields and any order. Punctuation is literal; matching ignores case. Use the record-type selector on the results screen and submit again to narrow the search.

Results show type, reference, description, related records, status and date. Open record shows its details. Matching screen names provide navigation shortcuts. Empty queries prompt for a term; no matches and errors are explicit. Company switching clears results and ignores pending responses from the previous company.

Results arrive in batches of 100. Load more uses the submitted term, so editing the input does not mix queries. Load all needed results before exporting: search exports cover the loaded rows only. Ranking is exact code/number/name/reference, then prefix, then other matches with stable type/ID ties. Company/module restrictions also apply to joined reference text. Credentials, audit and approval-policy collections are not searchable.

The earlier search checked few fields and read collections sequentially. This update broadens fields, adds related references and reads collections concurrently. It still scans company data in application memory. It is not an indexed full-text search engine or a large-data performance guarantee. Screen shortcuts do not bypass backend permissions.

Invalid Atlas credentials still require correcting the connection string; UI code cannot fix authentication. Keep your working settings and never reset business records to resolve connectivity.

## Upgrade while retaining data

1. Run npm run backup from your existing working MERN project; keep the backup private.
2. Extract the update separately and copy your current private .env into it. Keep MONGODB_URI, MONGODB_DB and JWT_SECRET unchanged.
3. Run npm ci and npm run build. If coming from before 1.2.0, follow UPGRADE.md and run npm run migrate for saved-grid indexes. 1.3.0 adds no financial schema migration.
4. Run npm run dev and npm run frontend in separate Terminals. Check existing records/balances, workspace links and search for a known number/reference.
5. Replace your existing Vercel project's source and deploy with the same environment variables and Atlas database. Exclude .env, backups, node_modules, dist and test-output from Git/uploads.

Do not run setup, bootstrap, demo, dropDatabase or SQL import against the initialized database. No journals, invoices, quantities or costs are changed by this release. Live Atlas/Vercel deployment was not tested here.
