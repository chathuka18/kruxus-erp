# KRUXUS 1.8.0 — Projects & Job Financial Management

Upgrade as before: keep your `.env`, run `npm ci`, then `npm run migrate`. Nothing changes for a company until an administrator switches the Projects module on. Existing data, numbering and screens are untouched.

## 1. Switching it on (administrator only)

*Administration › Control settings › Business profile* → tick **Projects & job costing** (next to Manufacturing). The same switch is in *Administration › Team access guide*.

Only users with the **ADMIN** role can activate or deactivate the module. The server refuses everyone else (403). Activation:

- creates accounts 1460 Employee advances (IOU), 4200 Project and job revenue, 5100 Job costs with 5110–5190 (Labour, Materials, Transportation, Subcontracting, Accommodation, Equipment, Administrative, Allocated overheads, Other), 6310 Labour absorbed and 6320 Overheads absorbed;
- seeds the nine FRD cost categories, each mapped to its GL account (editable under *Projects › Job cost categories*);
- adds sequences JOB, IOU, TS, MIJ and JCA to *Sequence numbering*, with the same auto/manual and next-number controls as the other sequences.

While the module is off, the Projects workspace, menus and job fields are hidden and every project API refuses. Users then get access through a new **PROJECTS** permission (read / write / approve / delete) in the user editor, or through a team template.

## 2. Team access guide

*Administration › Team access guide* offers ready templates: Receivables, Payables, Sales, Purchasing, Stores, Finance user, Finance manager, Project managers, Department heads, Project finance and Management. Each card lists what the team does and the exact permissions it grants. Pick a user and choose **Add to current access** or **Replace access in this company**. A matrix shows who can do what today. Every application of a template is audited (`ACCESS_TEMPLATE_APPLIED`).

## 3. What the FRD asked for and where it is

| FRD area | Implementation |
|---|---|
| Job master (§5) | *Projects › Jobs*. Unique Job ID from the JOB sequence, or manual. Fields: category, customer (blank = internal job), PM, branch, cost centre, SBU, dates, currency, contract value, estimated cost, budgeted profit, parent/sub-job (one level), description and attachment links. Billing milestones are entered on the job. |
| Status lifecycle | Draft → Pending approval → Approved → In progress ⇄ On hold → Completed → Financial closure → Closed, plus Cancel and Reopen. The creator can't approve their own job. Reject, hold and reopen need a reason. Every transition is in the job's History tab and the audit trail. |
| Budgets (§6) | Multi-line by cost category and optional period. Versioned: v1, then revisions that need a reason. Draft → Submitted → Approved, with a different approver. Approval freezes the version and supersedes the previous one. **Transfer between categories** creates a new revision. |
| Budget control | *Control settings › Budget control*: No check / Warn and log / Block. Checked on **every** journal that posts a job-tagged expense, from whatever source. Block refuses unless the poster has Projects approve authority; overrides and warnings are audited. |
| Cost definitions (§7) | The job P&L shows Approved budget, Committed (confirmed POs not yet billed), Actual (posted GL), Available, Actual − budget, ETC and EAC per category. ETC comes from the PM's forecast (*⋯ › Update forecast*). Until one exists it defaults to the unspent budget, so EAC never understates cost. |
| Revenue (§8) | AR invoices, debit memos, cash sales, sales orders and prepayments carry the job. **Milestone billing** creates a draft invoice from the job (*Billing & AR* tab); it can't bill the same milestone twice. Credit memos inherit the job of the original invoice. The tab shows invoiced, collected, outstanding and advances. |
| IOU (§9) | Request → submit → approve, with an exception reason required if the employee has overdue IOUs (settlement days in Control settings). Then disburse, including additional payments; settle in several batches with a receipt number per line, or an exception reason; refund; reverse a settlement with a reason; write off (approver only); auto-close at zero. A receipt number can't be settled twice for the same employee. Accounting: Dr 1460 / Cr cash; Dr job expense (+ recoverable input tax to 1300) / Cr 1460; Dr cash / Cr 1460. |
| Expense sources (§10) | AP bills, POs (commitment only), IOU settlements, bank payments, journals, timesheets (payroll allocation), material issues, GINs and allocations. Each one posts **one** GL line tagged with the job. The job P&L reads those tagged lines, so nothing is counted twice. |
| Procurement (§11) | The job flows PR → PO → GRN → bill-from-GRN. A direct AP bill can quote its PO, which relieves the commitment and inherits the job and category. |
| Payments & receipts (§12) | Job *Cash flow* tab and report: customer receipts and supplier payments allocated to job documents, advances, IOU payments and refunds, and job-tagged bank entries. |
| Resources & timesheets (§13) | *Projects › Resources* (employees, equipment, vehicles, subcontractors, with cost and billing rates). Multi-row timesheet entry, approval, then **Post approved timesheets**: Dr 5110/5160 by job / Cr 6310 Labour absorbed, so payroll is not counted twice. |
| Material issues | *Projects › Job material issues*: issue from a store at FIFO/WAC cost (Dr 5120 by job / Cr inventory), and returns limited to what was issued. |
| Job P&L (§14) | Revenue, direct costs by category, gross profit and margin, allocated overheads, net profit and margin, budget variance, ETC, EAC, forecast revenue and forecast profit. You can include or exclude sub-jobs and filter by date. The *Costing ledger* tab drills down to every GL line. |
| Overhead allocation / inter-company (§15) | *Projects › Job cost allocations*: by percentage of a total (must equal 100 %) or a fixed amount per job, credit 6320 or any account, and reversible. A benefiting company and inter-company reference can be recorded. Automatic inter-company invoicing is phase 2, as the FRD says. |
| Roles (§16) | Job creator / PM = Projects write. Department head / finance manager = Projects approve. Management = read. System administrator = activation, templates and the global switches. |
| Audit (§17) | Every create, approve, revise, settle, override, closure and reopen writes an audit entry. Jobs, budgets and IOUs also keep their own history. |
| Closure (§18) | The closure checklist covers billing and milestones, receivables, payables, IOUs, open commitments, unposted timesheets, draft documents and GL reconciliation. Closing needs every open item resolved or given an exception reason. It stores final revenue, cost and profit. A closed job rejects all postings until it is reopened (approver, with a reason). Completed and financial-closure jobs accept adjustments only from approvers. On-hold jobs block new POs and IOUs. |
| Business rules (§19) | Closed jobs reject postings. Recoverable input tax is never a job cost. Each GL line carries at most one job. Duplicate receipts are blocked, as is self-approval. |
| Dashboards (§20) | *Projects › Project dashboards*. **PM** (my jobs), **Finance** (unallocated postings, IOUs, approvals) and **Management** (most and least profitable jobs, revenue by category). Each shows active jobs, revenue, cost, profit, commitments, overruns, overdue IOUs and pending approvals. |
| Reports (§21) | *Projects › Project reports*: Job register, Job budget, Budget vs actual, Job income, Job expense, IOU outstanding (aged), IOU settlement, Supplier cost by job, Customer billing (with tax invoice numbers), Job cash flow, Job P&L / profitability, Job costing ledger, Job closure, Unallocated transactions. All of them can be filtered and exported like the other grids. |

**Job field on existing screens.** While the module is active, *Project / job* appears on AR invoices, cash sales, sales orders, customer and supplier prepayments, journals, AP bills, purchase orders, requisitions and bank entries. AP bills, POs, requisitions and bank entries also get *Job cost category*. A user without Projects access can still tag documents: they see only the open-job list (number and name).

## 4. Checks run for this release

- 119 API tests pass on the in-memory test database (`npm run test:model`), including 6 new project tests:
  - activation by an administrator only;
  - access templates;
  - job lifecycle with maker-checker approval;
  - budget versions, freeze, revision and transfer;
  - the FRD IOU scenario: 100,000 issued, 70,000 settled across two batches, duplicate receipt refused, missing evidence refused, 30,000 refunded, balance 0, account 1460 zero in the trial balance;
  - job P&L from a PO commitment relieved by its bill, a material issue and return, a posted timesheet, a 60/40 overhead allocation with sub-job roll-up, and a billed milestone;
  - budget Block with an approver override;
  - on-hold rules;
  - closure with exceptions;
  - a closed job refusing an invoice;
  - reopening.
- The production build passes.
- A browser run in Chrome found no browser errors. It covers:
  - activation;
  - the access guide;
  - creating a job with a milestone on screen;
  - settling and refunding an IOU on the IOU screen until it closes;
  - billing a milestone from the job and posting it;
  - the job P&L showing the new revenue;
  - the three dashboards, Budget vs actual, the Projects workspace and the job field on AP bills.

  Screenshots 21–27 are in `docs/screenshots`.
- **Not run here:** the suite against a real MongoDB replica set. The download host is blocked in this build environment. Run `npm test` against your Atlas test database before go-live.

## 5. Known limits

- Revenue is recognised as invoiced. Percentage-of-completion is not automated; post it as a job-tagged journal if you need it.
- Budget control works at job + cost category level, not per period.
- Attachments on jobs and IOUs are links, not uploaded files.
- Inter-company allocations record the benefiting company and reference only; automatic inter-company invoicing is phase 2.
