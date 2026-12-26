# KRUXUS 2.5 — every transaction checked, access under Users, VAT returns

Both test packs and a further audit of every module were entered through a running system on MongoDB and each result
compared with the expected figure: **554 checks, all passing**. The defects found on the way are listed below.

## Users and companies
- **Administration › Users** is one screen. Open a user and every company you have created is listed there: switch on the
  companies the person can open and choose the roles held in each. It does not matter which company is open.
- A company with no roles yet offers the standard roles; the one you choose is created in that company.
- The new-company form lists your users, so access can be given while the company is created.
- Changes take effect at once. Company administrators manage only their own company, and never their own access.
- Every system administrator opens every company, including companies created by another administrator.
- **Roles** has its own tab, with a company selector.

## Tax
- **Tax › VAT returns**: output and input VAT for any month or quarter beside the VAT accounts, the entries that explain a
  difference, filing (the VAT moves to VAT payable) and reopening. VAT in a filed period is locked.
- The VAT schedules include credit notes and reversals on their own dates, VAT on petty cash settlements and on bank
  charges. New report: VAT schedule vs ledger.

## Receivables and payables
- Ageing, customer and supplier statements, balance by GL account and the dashboards read the same open items at the
  chosen date, so they agree with each other and with the ledger, also for a past month end.
- Credit and debit memos, applications, prepayments and depreciation runs can be reversed.
- New customer and supplier statement with a balance brought forward and a running balance.

## Cash management
- **Cheque register** lists every cheque issued and received with its state: to print, printed, cleared, cancelled, returned.
- Reversing a cheque payment cancels its cheque; a returned deposit stays matched to its statement line.

## Fixed assets, projects, manufacturing
- Register, ledger and reports agree at every month end, also after splits, disposals and opening balances.
- Reversals take the cost off the job, cost centre and branch as well.
- A production order in progress can be cancelled (material returns to its store) and a completed one reopened.

## Automation
- Schedules run when the site's daily timer fires and also when anyone opens the company, each only once.
- Months missed are posted on their own dates. Hours are Sri Lanka time (`KRUXUS_TIME_ZONE` changes it).
- The nightly bank matching covers every company of every tenant.

## Clean companies
- Invoices, bills and milestone billing need a store only when they have stock items.
- Production uses the mapped work-in-progress and absorbed-cost accounts, whatever their codes.

## Updating
1. Replace the code and deploy. Keep the environment variables and the database.
2. In Vercel set `CRON_SECRET` to a private random value; both daily timers use it.
3. Sign in as system administrator and open each company once: it updates to schema 24 by itself.
4. If you have your own chart of accounts, map **VAT payable (returns filed)**, and with manufacturing the two production
   accounts, under General ledger › Account mapping.

## Checking your own site
```bash
KRUXUS_URL=https://your-site KRUXUS_EMAIL=you@example.com KRUXUS_PASSWORD=... npm run verify:live
```
It enters both packs and the module audit into new test tenants, compares every result, writes `verification-result.csv`
and removes each test tenant. Your companies are not touched. Each test tenant uses about 100 collections while it runs,
so check the collection limit of a free Atlas cluster first.

## Limits
- A production order is completed in one entry; part completions need separate orders.
- Rates (VAT, SSCL, withholding) are what you enter. Confirm them with your tax adviser before filing.
