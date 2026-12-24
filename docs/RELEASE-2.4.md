# KRUXUS 2.4 — GL batches by module, source drill-down, journal import, GL register, live dashboards

## GL batches by module
- Every posted journal now belongs to the module that produced it and takes its number from that module's own sequence:

  | Code | Module | Posted by |
  |---|---|---|
  | AR | Receivables | invoices, cash sales, debit/credit memos, receipts, prepayments, applications, write-offs |
  | AP | Payables | supplier invoices, credit adjustments, debit memos, payments, prepayments |
  | CA | Cash management | cash transactions, fund transfers, bank transactions, bank-reconciliation entries |
  | FA | Fixed assets | acquisitions/opening register, depreciation runs, disposals |
  | IN | Inventory | goods receipts, goods issues (GIN), deliveries, stock adjustments, revaluations, transfers |
  | MF | Manufacturing | raw-material issue and completion of production orders |
  | SV | Service | repair parts, labour and cost |
  | PM | Projects | timesheets, material issues to jobs, cost allocations, IOUs |
  | TX | Tax | SSCL accruals |
  | GL | General ledger | manual and imported journals, recurring journals, opening balances, deferrals, FX revaluation, year close |

- Batch numbers look like `AR-000123`. The ten sequences ("GL batch – …") are under **Sequence numbering** and can be given
  their own prefix, digits or yearly/monthly restart like any other sequence.
- Upgrading a company (schema 23) numbers every journal posted before 2.4, oldest first, by module.

## Two-way links between the ledger and its documents
- Every document, receipt, payment, GRN, GIN, adjustment, asset, depreciation run, production order, job transaction and
  journal voucher has a **GL entries** tab listing its batches (module, batch number, lines). A batch opens with one click.
- A batch (General ledger › Posted journals, the GL register or a dashboard) shows its module, posting date, lines and the
  **source document**, which opens with one click: an AR batch opens the invoice, the invoice shows the AR batch and its IN
  (goods issue) batch, and so on. Reversals link to the batch they reverse.

## Journal transactions import
- **Administration › Data import › Transactions › Journal transactions (GL)**: one row per line — journal reference, posting
  date, account code, description, debit, credit, cost centre, branch, memo, Post (Yes/No).
- Rows with the same reference become one journal. Everything is checked before anything is saved: account codes, one
  side per row, same date per journal, balance per journal, open period and protected control accounts (AR, AP and stock
  control accounts are posted through their sub-ledgers). A reference already imported is refused.
- Committed journals are created as journal vouchers and posted as GL batches (`GL-000001` …); "No" in Post leaves a
  draft for review and approval.
- The AR invoices import no longer refers to any outside system; its group column is "Invoice group reference".

## GL transaction register
- **General ledger › Inquiries › GL transaction register** (also under each module's Inquiries, pre-filtered): every posted
  line for a period with batch, module, date, source document, account, description, debit and credit.
- Period presets (this month, last month, quarter, year to date) or any dates; module chips; account; free-text search;
  grouped by batch or flat; totals with a balance check and the value split by module; Excel and PDF export.
- Needs Reports plus accounting, finance or banking read rights.

## Live segment dashboards
- Each workspace now opens on its own figures, calculated from the ledger and sub-ledgers when you open it:
  - **Receivables / Payables**: balance, overdue, invoiced/billed and collected/paid this month, DSO/DPO, ageing by due
    date (current, 1–30, 31–60, 61–90, 90+), 12-month invoiced-vs-collected, largest balances, latest documents,
    exceptions (90+ days, over credit limit, bills due in 7 days, unbilled GRNs, drafts, unapplied credits).
  - **General ledger**: revenue and expenses with month-on-month change, net profit and net margin YTD, cash, GL batches by
    module, top expense accounts, latest batches, open past periods, non-zero opening balance clearing.
  - **Cash management**: cash position, money in/out, net flow, balance by cash account, unmatched statement lines.
  - **Fixed assets**: cost, accumulated depreciation, net book value and % depreciated, depreciation by month, NBV by
    asset class, highest-NBV assets, additions this year, assets reaching full depreciation within 12 months, missed
    depreciation runs.
  - **Inventory**: stock value, receipts vs issues, stock turns, value by warehouse, highest-value items, reorder list,
    slow movers, negative balances.
  - **Manufacturing**: open orders, output and wastage trend, yield, cost by product, late orders, high-wastage batches.
  - **Projects**: active jobs, contract value, job cost and revenue trend, margin, cost by job, over-budget and loss jobs.
  - **Sales / Purchasing, POS, Tax, Service**: trends, top items and parties, open orders, tenders, output vs input tax.
- KPI cards carry 12-month spark lines; charts have hover values and a table view; every figure, list entry and
  exception opens the screen or record behind it. Quick actions sit at the top; the full screen list is below.
- Figures show only to people with rights on that area.

## Interface
- Softer buttons, segmented period controls, chips and module badges throughout; duplicate page titles removed on
  dashboards and the register.

## Upgrade
- Run the company upgrade (offered automatically to the system administrator) to number existing journals.
