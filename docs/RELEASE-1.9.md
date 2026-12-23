# KRUXUS 1.9.0 — standard ERP structure

1.9 reorganises KRUXUS the way a standard ERP (Acumatica-style) is laid out and fills the gaps found against standard ERP blueprints (GL, AP, AR, Cash & Banking, Fixed Assets, Inventory, Purchasing).

## Upgrade

Keep your database and `.env`. Install, build and start as usual. The first time an administrator opens a company, it upgrades itself (schema 19) and adds, only where missing:

- accounts 1520 Prepaid expenses, 1550 Employee IOUs, 1590 Fixed asset clearing (FA accrual), 2350 WHT payable, 2450 Refundable deposits, 2700 Deferred revenue, 4950 Gain/loss on disposal, 6250 Bad debts written off, 6650 Bank charges, 6660 Stamp duty;
- payment methods (CASH, CHEQUE, TRANSFER, CARD), entry types (BANKCHG, STAMP, INTEXP, INTINC, OTHPAY, OTHREC), reason codes (ADJUST, ISSUE, RECEIPT), customer classes (THIRD, RELATED), vendor classes (LOCAL, FOREIGN, RELATED), deferral codes (PREPAID, UNEARNED) and a GENERAL fixed asset class.

Existing records are never changed.

## Navigation

Every workspace now has the same sections in the same order: **Transactions, Processes, Inquiries, Reports, Profiles, Preferences**. New workspaces: **General ledger** (was Finance), **Cash management** (was Banking) and **Fixed assets**.

## What is new

| Area | New |
|---|---|
| General ledger | Manual journals are pure GL entries (no bank fields). A journal that touches a cash account is refused with a pointer to Cash transactions / Fund transfers. Deferral codes; *Run deferral recognition* for all schedules of a month; deferral from a posted bill. |
| Payables | Vendor classes (AP account, terms). AP ageing with configurable brackets (default 7). AP balance by GL account. |
| Receivables | Customer classes (AR account, terms, credit limit). *Write off small balances* process (customer must allow write-off; needs approve rights). AR ageing (7 brackets). AR balance by GL account. AR invoices imported from Excel as drafts (WMS invoices). |
| Cash management | Cash accounts (bank and petty cash), payment methods, entry types, **Cash transactions** (bank charges, interest, stamp duty… with release and void), **Fund transfers**. |
| Fixed assets | Fixed asset classes with useful life, method, gain/loss and FA-accrual accounts and a tax book. Auto-numbered assets (FA0001) with location, division, custodian, serial, units. *Place in service*, *Calculate depreciation* (preview, then one journal; first month prorated by days; catch-up), *Convert purchases to assets* (bills to the FA accrual account), *Dispose* (reason, proceeds, gain/loss), *Split* units, *Transfer*. Reports: register, FA balance by GL account, 12-month forecast, tax vs book, FA transactions. Opening register import with accumulated depreciation. |
| Inventory | Item classes (type, valuation, UOM, GL accounts as defaults). Reason codes on receipts/issues/adjustments pick the GL account. |
| Everywhere | **Attachments** tab on every record (upload, download, remove; 8 MB per file; audited). |
| Data import | Administration › **Data import (Excel / CSV)**: download a template per master (Template, Instructions, Codes sheets), upload .xlsx or .csv, row-by-row validation, then import. Codes (not internal IDs) for accounts, classes, stores, suppliers, tax. Normal amounts (1,500.00). 19 import types including the opening fixed-asset register and AR invoices. The old CSV text box stays as *Master CSV import (legacy)*. |

## Tests

127 model tests pass (1 skipped), including `test/structure.test.js` for every 1.9 flow; the browser smoke test passes.
