# KRUXUS 2.0.0 — multi-tenant platform, roles, approval maps and automation

2.0 follows the order of a professional ERP implementation (as in the Acumatica Implementation Guide): prepare the instance and tenant, prepare the company and its features, set up roles and users, define approval maps, import data and opening balances, automate, and go live with a checklist.

## Upgrade from 1.x

Keep your database and `.env`. Build and start as usual. The first time an administrator opens a company it upgrades itself to schema 20: it adds the predefined roles and account 3900 *Opening balance clearing*. Existing users keep their direct rights. Assign roles next (Administration › Users & company access) and you can then remove the old direct rights.

The automation scheduler runs inside `npm start` every 5 minutes. For a serverless deployment, set `DISABLE_SCHEDULER=1` and call `GET /api/automation-cron` with `Authorization: Bearer $CRON_SECRET`.

## Tenants (separate databases)

- The database in `MONGODB_DB` is the **main** tenant. It also holds the tenant register.
- Each new tenant gets its own database, `MONGODB_DB_<code>`, with its own users, companies, roles and data. Nothing is shared between tenants.
- **Tenants** (Administration › Security) is for system administrators of the main tenant. You can create a tenant (code, client name, first company, currency, administrator) and suspend or reactivate one.
- Users sign in with the **tenant code** on the sign-in page. Leave it blank for the main tenant.

## Companies, users and roles

- A **role** is a set of access rights by area: View, Create/edit, Approve/post, Delete/void. Rights come from roles. You do not set rights on users.
- 12 predefined roles:
  - Company administrator
  - Finance manager
  - Accountant
  - AP clerk
  - AR clerk
  - Purchasing officer
  - Purchasing manager
  - Store keeper
  - Production officer
  - Sales officer
  - Project manager
  - Auditor (read only)
- You can copy any role, or create your own.
- **Users & company access** lets you give a user access to a company with one or more roles, change their roles, or remove their access. One user can have different roles in different companies.
- *System administrator* means a user with all rights in every company of the tenant.

## Enable / disable features

Administration › **Enable/disable features** has one switch per company for each of these:

- Inventory
- Manufacturing
- Dispatch (GIN)
- Lot/serial
- Fixed assets
- Projects
- POS
- Service & repairs
- Multi-currency
- Bidding
- Deferrals
- Approval maps
- Automation

A feature that is switched off disappears from the menus, and the server refuses its screens.

## Approval maps

- One map applies to one document type:
  - purchase orders
  - sales orders
  - supplier bills
  - supplier debit memos
  - customer invoices
  - customer credit memos
  - manual journals
  - bank deposits/withdrawals
  - cash transactions
  - bank reconciliation statements
- **Multistage:** steps run one after another.
- **Parallel:** several active maps for the same document type all have to approve.
- **Conditions:** a step can apply from or up to an amount, for a branch, or for chosen parties.
- **Approvers:** named users, or everyone with a role. A step can need *any one* approver or *every* listed approver.
- The person who prepared a document (or edited it) can never approve it. A step that the same person already approved can be skipped automatically.
- **Delegation:** an approver can hand their approvals to someone else for a period. Decisions are recorded "on behalf of" the approver.
- **My approvals** is an inbox for every user. Each document also has an **Approval** tab showing the route, who approved and when, and buttons to request approval, approve or reject.
- Notifications (the bell in the header) tell approvers when a document is waiting and tell the preparer when it is approved or rejected.
- Posting, confirming or releasing a document is refused until its approval is complete. Editing a document after approval cancels the approval.

## Automation

Administration › **Automation schedules** (daily, weekly or monthly), each with *Run now* and a run history:

- depreciation for the previous month
- deferral recognition
- recurring journals that are due
- draft requisitions for items below their reorder level
- overdue-invoice alerts
- reminders for approvals waiting more than 2 days
- a low-cash alert

## Data import and opening balances

Data import lists the scenarios in implementation order. New in 2.0, under **Opening balances (go-live)**:

- opening GL trial balance (receivable, payable and stock control accounts are refused)
- open customer invoices
- open supplier bills
- opening stock

All of these post against **3900 Opening balance clearing**, which must end at zero.

## Attachments

- A bigger drag-and-drop area.
- The number of files shows on the Attachments tab.
- PDFs and images open in a preview inside the screen, with a separate Download button.

## Decisions and go-live

- **Dashboard:** KPI cards for:
  - revenue and growth
  - gross margin
  - net profit for the year to date
  - cash
  - receivables and payables, with the overdue amounts
  - stock value
  - approvals waiting

  It also has 12-month charts (revenue and gross profit; expenses and net profit) and a *Needs attention* list.
- **Implementation checklist** (Administration): 15 go-live steps in six phases, checked against the real data, with links to the screens.

## Tests

- `npm run test:model`: 129 pass, 1 skipped. This includes `test/platform.test.js`, which covers tenants, roles, features, multistage, parallel and conditional approvals, delegation, rejection, opening balances, automation and the checklist.
- The browser test passes.
