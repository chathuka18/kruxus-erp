> **From 2.6** the everyday screen is described in [RELEASE-2.6.md](RELEASE-2.6.md). This guide describes the detailed matching screen (Cash management › Detailed matching). Sections 5 and 6 are replaced by 2.6: receipts and payments need one optional Reference, and statement columns are found automatically.

# KRUXUS 1.5 — bank reconciliation guide

This release adds all four bank-reconciliation phases to the MERN application. It retains the orange workspace UI and existing financial records. Read BANK-SPEC-COVERAGE.md for boundaries before using client records.

## 1. Upgrade without changing your database

1. In your CURRENT working MERN folder, run `npm run backup`. Keep the resulting backup and your private `.env`. Do not include either in Git or send them to anyone.
2. Stop the backend and frontend with Control+C in their Terminal windows.
3. Extract the new ZIP into a NEW folder. Copy your current MERN `.env` into the extracted `kruxus-mern` folder. Keep exactly the same MONGODB_URI, MONGODB_DB and JWT_SECRET. Do not copy the old Java/MySQL settings.
4. Open Terminal. Type `cd ` with a space, drag the extracted `kruxus-mern` folder into Terminal and press Return.
5. Run these commands individually:

```bash
npm ci
npm run migrate
npm run dev
```

6. Open a second Terminal in the same folder and run `npm run frontend`.
7. Open http://localhost:5173 and check the footer says KRUXUS 1.5.0. Sign in with your existing account.
8. Compare existing trial balance, bank balances, AR/AP balances and stock with the old release before new postings.

Do NOT run setup, bootstrap, demo, restore, or database deletion commands for this upgrade. Migration version 4 adds/verifies indexes and the schema marker; it does not rewrite financial documents, journals or opening balances. If migration fails, stop and retain the old release and backup; do not delete data to force it through. Reverting code is not a substitute for reviewing transactions entered under the new version.

## 2. Vercel update

Back up and run the migration locally first. Deploy the updated source through your existing Vercel project, retaining its existing private environment variables and MongoDB database. Do not upload `.env`, backups or node_modules. The build remains `npm run build`. After redeploy, check the 1.5.0 footer and test login, one existing document, bank workspace and a report.

The optional nightly job is `/api/bank-cron`, scheduled at 01:00 Sri Lanka time in vercel.json. Set CRON_SECRET in Vercel. This endpoint requires a matching Bearer secret. If email delivery is wanted, also configure RESEND_API_KEY, BANK_RECON_EMAIL_FROM and BANK_RECON_EMAIL_TO with an authorized sender. Otherwise overdue notifications are retained in the database outbox. Provider quotas, scheduling and email delivery must be checked in your deployment; they were not live-tested here.

## 3. Give people their responsibilities

Use Administration → Users → permissions. Give the required company access and Banking Read/Write/Approve grants as appropriate, and set Bank role:

| Person | Bank role | Work |
|---|---|---|
| Data-entry staff | CLERK | Capture payments, import and reconcile with Write |
| Reviewer | SUPERVISOR | Review duplicate overrides and matching rules with appropriate grants |
| Independent approver | FINANCE_MANAGER | Configure bank controls, approve or reopen with appropriate grants |
| Reviewer without changes | AUDITOR | Read-only bank review |

An administrator has broad access, but cannot approve a reconciliation they prepared. Create a second authorized user for approval. Do not share one login between preparer and approver. Other financial operations still require their own module permissions.

## 4. Set up each bank

Open Banking → Bank reconciliation → choose an account → Settings. Register the bank account and its GL first if none exists. Configure currency, charge/interest/suspense/FX accounts, date window, cheque window, amount tolerance, auto/suggestion thresholds, starting statement balance and cheque-book range. Defaults are zero amount tolerance, 5-day ordinary window and 15-day cheque window. Do not reinterpret an existing GL's transaction currency; use a new registered account for a different currency.

Use a real, reviewed opening balance for the selected statement period. A starting balance is not a replacement for posting missing opening ledger balances. Keep control accounts separate from bank charges, interest and suspense.

## 5. Enter receipts and payments

Create the customer/supplier and invoice/bill in the normal AR/AP workspace, post it, then record its settlement. Choose the registered bank GL and payment method. Internal RCPT/PAY document numbers and the bank's reference are separate fields.

- Received transfer: enter the bank/customer reference. Spaces are accepted; case, spaces and reference separators normalize for matching.
- Outgoing transfer: the PAY reference is generated. Send that reference with the actual bank payment.
- Received cheque: enter six-digit cheque number and drawee bank code.
- Issued cheque: configure the cheque book; the next unused leaf is allocated and cannot be reused.
- Card/cash deposit: capture the settlement/deposit batch reference.
- Direct debit: set the party's mandate and use that method.
- Manual bank journals and bank movements also require references. Bank transfers generate their transfer reference.

The server validates these rules even if a request bypasses the form. Duplicate normalized reference + bank + amount within 90 days is blocked; a supervisor must supply a meaningful override reason. The reason is audited. Update external integrations to send paymentMethod and bankRef where required.

Existing posted records without references appear under Missing references. Supply the reference, method and correction reason there. This repairs metadata, not the ledger amount or posting date. Reconciled/closed entries cannot be silently repaired or reversed.

## 6. Import a statement

In Bank reconciliation, select the bank and period, then Import:

1. Choose CSV, XLSX, MT940/942 or CAMT.053 XML. Maximum upload is 3 MiB and 5,000 rows; XML/expanded workbook limits also apply. Import one account/statement at a time.
2. Map CSV/XLSX headings to date, reference, narrative, signed amount (or debit/credit), and optional running balance. Select the date format. Saved mappings can be reused.
3. Enter/check opening and closing balances where the format does not supply them.
4. Preview the first 20 valid rows and read ALL row errors. Correct the source before confirming when needed.
5. Confirm. The system retains the original file, skips duplicate line hashes, validates the balance movement and runs matching.

A statement row's debit is money out of the bank; credit is money in. Confirm your bank's export convention before import. Undo is allowed only for an import without matched/closed lines. Download the original from the import history when reviewing an issue.

## 7. Match and investigate

The left panel shows bank lines; the right shows unreconciled ledger transactions. Use Suggested, Unmatched, Matched and History tabs, search/date/amount controls and Excel export. Matching uses references, cheque numbers, amount/date tolerances, grouped payments, party names and saved aliases. Equal-score competing candidates are left for review.

For manual matching, select the bank line(s) and the related ERP transaction(s), check selected totals and choose Match selected. Up to 20 items can form a group. A tolerated difference requires a suitable adjustment GL and posts an auditable adjustment. Use the reason field for overrides and corrections. Unmatch reverses an automatically posted adjustment and releases the original items; closed matches stay locked.

For a line absent from the ledger, use Create entry: AR receipt/AP payment with allocation, bank charge, interest, transfer or unidentified receipt to suspense. Review tax code where applicable. Do not create a second receipt if one already exists. Unidentified receipts can later be allocated through Unidentified without moving the bank again. Bank errors are exceptions, not ledger income/expense; select the original error and opposite correcting line to clear the pair.

Returned payments require review of the original settlement and its reconciliation before reversal. Do not force a second conflicting match. Rules can learn a reviewed payer alias or reference pattern; enable automatic posting only after checking GL/tax treatment. Keyboard: arrows navigate, Space selects; A/R accept/reject, C creates and U unmatches in the relevant context.

## 8. Close the period

Read the balance bar: statement closing, book, deposits in transit, unpresented payments, bank errors, unrecorded bank items and difference. Outstanding ERP movements can carry forward. A zero numerical difference alone is insufficient: unrecorded bank items must be resolved or recorded as justified bank errors.

In History, start the reconciliation for the period, review it, then submit. A DIFFERENT Finance Manager logs in and approves. If data changed since submission, resubmit the refreshed snapshot. Approval freezes the reviewed snapshot and locks covered bank postings. A Finance Manager can reopen only the latest approved period, with a reason. Use the normal controlled reversal workflow after reopening; do not edit MongoDB directly.

Download the statement PDF or Excel and review Reports: outstanding ageing, unidentified receipts, stale cheques, missing references and auto-match rates. Audit shows before/after details and reasons. Retain the report and original bank statement under your company's retention policy.

## 9. Pilot checks before clients use it

Test your own bank exports, positive/negative amounts, cheque returns, duplicates, matching, independent approval, backup restore and real user permissions in a separate test database. Verify opening/closing balances and ledger totals against the bank. Measure matching quality over a real month. Synthetic test success does not establish the PDF's 85%/95% real-data targets. Advanced FX advances and cross-currency quick entries require the review described in BANK-SPEC-COVERAGE.md.
