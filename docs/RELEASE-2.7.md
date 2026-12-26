# KRUXUS 2.7 — fiscal calendar, linked fields and the audit file

## Fiscal calendar (General ledger › Fiscal calendar)
- Choose the month the financial year starts in. Periods are then numbered from it: with April, `01-2026` is April 2026 and
  `12-2026` is March 2027. The year can be named after the year it starts in or the year it ends in.
- "Create 2026" makes the twelve periods. Select one or more months on the calendar to open, close or reopen them.
- Periods close in order and not while drafts are left in them. Receivables, payables, cash, inventory and fixed assets can be
  closed for a period before the general ledger.
- Only a system administrator reopens a period, and a reason is required.
- "Close year" posts income and expenses to retained earnings on the first day of the next year. "Reopen year" reverses it, so
  an audit adjustment can be posted before the year is closed again.
- Statements, reports, dashboards, depreciation, recognition, VAT, SSCL, budgets and yearly number series follow this calendar.
- The calendar cannot be changed after a year is closed. Reopen the year first.

## Linked fields
- Every field that points to another record is chosen from a list. The search button beside it finds the record by code, name or
  details, and adds a new one without leaving the form, if the user has the right to.
- Approval flows (before: approval maps) name people, roles, branches and amounts. Approval policies that listed user numbers
  are turned into approval flows during the upgrade.
- Percentages are typed as percentages, lots and serials in rows, suppliers of a quotation request from the supplier list.
- Lists and record screens show names and links in place of internal numbers. The browser's own prompt boxes are gone.

## Audit (new workspace)
- **Audit file › Checks:** trial balance, balance sheet, customers, suppliers, stock, fixed assets, received-not-billed, VAT and
  bank against the ledger, the previous year's close, document numbers, drafts and open periods.
- **Audit file › Schedules:** 35 schedules, each with its Excel export, and links to the documents behind it. "Export audit file"
  puts all of them in one workbook with a contents sheet.
- **Audit file › Samples:** random, by value or highest amounts. The same seed gives the same sample again.
- **Audit trail:** the full history, not only the latest 500 entries, with user, record, old and new value and reason. Each record
  has its own History tab. Changes are recorded with old and new values from 2.7 on; earlier entries show the action only.
- **Sign-in history** is kept from 2.7 on.
- **Auditor access:** Users › the auditor › role "Auditor (read only)" and the date the access ends.
- A manual journal can be marked as an audit adjustment. The audit trial balance shows adjustments in their own column.

## Update
1. Deploy the code. Keep the database and all settings.
2. Sign in as system administrator and open each company once: the upgrade runs by itself. Monthly periods are renumbered, and
   dates, status and entries stay as they are. Companies in rupees are taken to start in April until a month is chosen.
3. Open General ledger › Fiscal calendar in each company, check the first month and save. A period longer than one month is
   divided into months when you press "Create" for that year.

## Limits
- One calendar per company, with calendar months. 4-4-5 weeks and a separate 13th period are not included; year-end adjustments
  go into the 12th period after the year is reopened.
- The audit file covers what is recorded in KRUXUS. Signed contracts, bank confirmations, board minutes and payroll records come from
  elsewhere, and can be attached to the documents.
