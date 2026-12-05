# Operating KRUXUS from your first login

## 1. Prepare the company

Open **Company settings** and edit your company name, address, phone and tax registration. Base currency is fixed once created. Create branches and cost centers if you need them. Create your fiscal period under **Fiscal periods** before posting anything. It must cover the dates you plan to enter.

Open **Chart of accounts**. Bootstrap supplies Cash 1000, AR 1100, Inventory 1200, Input VAT 1300, fixed asset/WIP accounts, AP 2000, Output VAT 2100, GRNI 2200, customer advances 2300, supplier advances 1500, capital/retained earnings and income/expense accounts. Create additional cash-enabled debit-normal ASSET accounts for separate banks/card clearing. Create appropriate FX gain INCOME and FX loss EXPENSE accounts when needed. Configure tax rates using basis points: 1800 means 18%. Select inclusive or exclusive pricing and the input/output tax GL accounts.

Create suppliers, customers, warehouses and items. Select STOCK or SERVICE; set inventory/COGS/revenue/expense accounts. Item costing/tracking policies are controlled once saved. A barcode must be unique. Use NONE, LOT or SERIAL tracking. For tracked movements, enter one allocation per line in the form `tag,quantity,YYYY-MM-DD`; expiry is optional unless the item requires it. Serial quantities are one each. All allocations must sum to the movement quantity.

## 2. Enter opening balances

Use **Opening and adjustments** for opening stock. Select an item, warehouse, date, positive quantity, **total** stock value, opening flag and capital/opening offset account. Enter lot/serial allocations where applicable. This posts stock and its balanced GL entry together.

Use a reviewed opening journal for non-subledger balances. Manual journals cannot directly bypass AR/AP/inventory control workflows. Existing customer/supplier balances need a reviewed migration plan; this package does not import your MySQL transaction history.

Use **Master CSV import** for batches of new masters. Column names match the form/API fields, for example `code,name,email,taxNumber`. Amount columns ending `Minor` contain integer minor units, not displayed currency units. Keep **Preview** checked first. Review the preview records; no data is retained by preview. Clear Preview and resubmit to commit. Existing master codes cause an error; imports never overwrite them.

## 3. Buy goods

For a simple purchase, create an **AP_BILL** under **Invoices and bills**. Select the supplier, invoice/due dates, warehouse and supplier invoice reference. Add item/service lines and tax. Save the draft, review it, then Post. A stock bill posts inventory, input tax and AP together.

For a separate receiving workflow, create a PURCHASE order, review and Confirm. Under **Deliveries and goods receipts**, choose that order, dates/warehouse and the quantities received on each source line. Partial receipts are allowed. Saving moves received stock and credits GRNI, and creates a linked draft bill. Open that bill and Post it to clear GRNI and establish AP. Do not also create an unrelated stock bill for the same receipt.

Pay under **Receipts and payments** with AP_PAYMENT. Choose supplier, date, cash account and amounts allocated to open bills. Partial and multiple allocations are supported. When applicable, enter withholding amount, a withholding liability account and certificate reference; the allocation is gross and cash is reduced by withholding.

For independent review, prepare a **Supplier payment plan**, select bills and planned amounts, have another authorized user Approve, then Pay. The server rechecks current outstanding balances when paying.

## 4. Sell and collect

Create AR_INVOICE, choose customer/dates/warehouse, enter lines and Save. Post after review. Stock availability and customer credit limits are checked during posting. Posting recognizes revenue/tax, AR and FIFO/WAC COGS. Saving a draft alone does not change the ledger.

For separate delivery, create a SALES order, Confirm, then create a partial/full fulfillment under **Deliveries and goods receipts**. Delivery moves stock and COGS. Post the linked invoice to recognize AR/revenue/tax without moving stock again. Quotation conversion creates a sales-order draft.

Record AR_RECEIPT under **Receipts and payments**, choosing the customer and allocating money to posted invoices. The balance updates immediately. A receipt with withholding uses an appropriate tax-receivable ASSET account.

## 5. Correct a record

Use Edit on supported master records and draft documents/orders. A stale version is rejected: reload before applying your change again. Posted financial transactions are immutable.

Use **Credits and returns** for partial corrections. Choose the original document, date/reason and source quantities. Select Physical return only when goods actually move back. For tracked goods specify the original lot/serial allocations. The system bounds quantities by what was originally invoiced less prior credits. An AP value-only stock credit reduces inventory value; insufficient remaining value is rejected.

A credit first reduces the original outstanding amount. Excess becomes Available credit. Use Apply for another compatible outstanding document or Refund to pay/receive the unused balance through a cash account. These actions cannot exceed available credit.

Use Reverse for a receipt/payment entered incorrectly. It keeps the original and reversal journals and restores the outstanding allocation. Unmatch bank statements first. Certain documents with subsequent credits require a reviewed correction instead of automatic settlement reversal.

Fully outstanding unfulfilled documents can use full reversal. Fulfillment-linked or credited documents use credit workflows. Draft documents/journals/bank movements can be voided with a reason.

## 6. Customer/supplier advances

Under **Customer and supplier advances**, choose AR_ADVANCE or AP_ADVANCE, party, date, cash account and amount. This uses a separate advance control account, not invoice revenue/expense. Apply the available balance to an outstanding invoice/bill, or refund the unused amount. Amounts and remaining balances are checked transactionally.

## 7. POS

Open **POS registers and sessions** with a register name, warehouse, cash account and physical opening cash. Opening cash is a till count, not a second GL opening entry. A cashier/register cannot have two open sessions.

Create a sale under **POS sales and tenders** using your own open session. Add items and one or more cash/card-clearing tenders. Tenders must equal the sale exactly. Save posts the invoice, stock and allocated receipts together.

Use **POS returns and refunds** with an open session and the original POS invoice. Select returned quantities and original tags. Refunds use the original tender accounts. At closing, enter counted cash and a variance explanation when needed. Expected cash is opening cash plus that account's sales less its refunds. Closing a session does not manufacture a variance journal.

## 8. Inventory controls

Use **Warehouse transfers** for stock relocation. Value and expiry follow the movement. Use **Inventory value adjustments** for a reviewed signed change to the value of existing stock; quantity remains fixed and FIFO layers are adjusted.

Under **Stock count worksheets**, enter the warehouse/date, variance EXPENSE account, reason and item count quantities. Receipt unit cost is required for positive discrepancies. Lot/serial allocations describe the discrepancy being posted, not the entire shelf count. A different user with INVENTORY Approve permission must Post the count. If stock changed since counting, the worksheet is rejected and must be recounted.

Stock cannot be negative. Reserved repair stock is unavailable to other issues. Backdating stock before an existing movement is rejected rather than silently changing historic FIFO/WAC costs.

## 9. Banking

Create a bank account linked to a unique cash-enabled GL. Use **Bank movements** for deposits, withdrawals and transfers; Save creates a draft and Post updates GL.

Use **Import bank statement** with CSV columns `date,description,reference,debit,credit`. Displayed CSV amounts are normal currency units, such as 1500.00. Bank statement direction is the bank's direction: a customer deposit is typically a statement Credit and matches a GL bank Debit. Imported lines do not create accounting entries. Duplicate fingerprints are rejected.

Use **Automatic bank matching** to match unique exact date/amount/direction pairs. Ambiguous entries remain unmatched. On an individual line use Candidates to review nearby dates, then Match with the journal and line index. The first index is 0. Unmatch a wrong selection before choosing another.

Prepare a bank reconciliation with the closing date/balance. Resolve unmatched statement lines and ledger differences, obtain configured approval, then Complete. Completed dates block further bank posting/import/unmatching until an administrator reopens the reconciliation with a reason.

Register a cheque only against a posted AP payment from that bank. Clear only after its payment is matched to a bank statement. A bounced/cancelled cheque reverses the linked payment; unmatch it first.

## 10. Currency

Create **Dated exchange rates** before foreign trade documents. For USD with LKR base, rate 300 means LKR 300 per USD 1. Use the foreign currency code on the document; line prices are entered in that currency. Posted GL/inventory use base values and preserve native snapshots.

Use **Foreign currency settlements**, select the same currency and allocate amounts in that foreign currency. Configure a gain/loss GL account of the appropriate type when the dated settlement rate differs from the document carrying rate.

Use **Currency revaluation** with its date and gain/loss accounts to restate open foreign trade balances. Historic reconciliation uses dated revaluation events. Credits after revaluation use an explicit gain/loss account where needed. Bank reconciliation and credit/advance cash balances in this version are base-currency workflows; see COVERAGE.md before designing foreign-bank operations.

## 11. Assets and finance

Create an asset category with asset, accumulated depreciation and expense accounts. Enter an asset, cost/salvage/life and straight-line or reducing-balance method. Reducing balance uses an annual basis-point rate. Capitalize once. If the acquisition is already posted, select Existing journal so capitalization verifies and links its unallocated asset debit instead of duplicating it.

Depreciation catches up cumulatively to the selected month, cannot repeat a month or run backwards, and respects salvage. Transfer to a branch or Dispose with proceeds, cash account and the appropriate gain/loss account. Disposal removes cost and accumulated depreciation.

Create recurring templates and deferred expense/revenue schedules under their screens. Run/Recognize manually; duplicate months are rejected. Use budgets for a GL account/date range and optional cost center. Assign cost centers/branches on journal/trade lines where needed.

Close fiscal periods after drafts are posted/voided and reconciliations reviewed. Administrators can reopen an ordinary period with a reason. To close a fiscal year, every covered period must be closed with no date gaps. Post the closing transfer into the next open period. Completed fiscal years cannot be reopened through ordinary period maintenance.

## 12. Procurement and repairs

Create an RFQ with at least three invited suppliers and matching item/quantity lines. Issue, then enter supplier quotations. A revision supersedes the previous quotation. Select an active unexpired quotation with a justification. Selection creates a draft PO and purchase-award record. An independent authorized reviewer must approve the award before PO confirmation; any configured ORDER policy also applies.

For repair work: intake → diagnosis → quotation → customer acceptance → parts/labour → independent QC → invoice → receipt → handover. Reserve parts under **Repair stock reservations** before scheduling work. Issue or Release reservations. Use the repair's Return part action for unused issued stock before QC/invoicing; cost returns from WIP. Labour accrues WIP/labour liability. Invoicing clears WIP into COGS. Handover requires the invoice to be paid. Warranty claims are date-checked and reviewed as Accept/Reject/Resolve; a claim record alone does not automatically post a replacement sale.

## 13. Reports and export

Use **Reports** for operational controls. Always check TB balance, BS balance, AR/AP reconciliation and inventory reconciliation after a test cycle. Use **Report catalog** for the original named report definitions, dates, grouping/detail, filters, sorting, charts and comparison columns. Excel/PDF exports use the displayed report result. Generic table layouts and operational cash/tax outputs are not statutory certifications.

Use View on an invoice/bill for a printable document, then Print / Save PDF. Company and party tax data must be configured first. Lists also provide search, column filters, sorting and filtered/all-row Excel export.

## 14. Backup and deployment

Run `npm run backup` from the project directory with your .env configured. Keep the resulting backup private: it includes business records and password hashes. Do not delete the old Docker volume or SQL backup during testing.

For Vercel follow START-HERE.md: initialize a separate Atlas database locally, deploy this source and configure server-only MONGODB_URI, MONGODB_DB and JWT_SECRET. Keep bootstrap credentials out of Vercel client variables. Deployment and verification in your account are separate from the local integration results.
