# KRUXUS 2.6 — bank reconciliation that does itself, and one screen for every automation

## Bank reconciliation (Cash management › Bank reconciliation)
1. **Load the statement.** Choose the file or drop it on the screen: Excel, CSV, MT940 or CAMT.053, as the bank exports it.
   The heading row, columns, date style, balances and the bank account are found in the file. If the columns cannot be
   recognised, you point at them once in a preview.
2. **Answer what is left.** Each remaining line shows one suggestion and the reason for it. Confirm it, or choose something else.
   "Confirm ready" confirms every suggestion that stays inside cash management.
3. **Finish.** The reconciliation is checked and sent for approval in one step.

### What is done without asking
| Line on the statement | What happens |
|---|---|
| Receipt or payment already entered | Matched by reference, cheque number or document number, or by amount with a known name |
| Bank charge or interest, up to your limit | Posted to the account set for it |
| Transfer between your own accounts, seen on both statements | Posted once, both lines settled |
| Card takings paid out by the bank | Commission posted, card receipts cleared |
| Bank error and its reversal | Cleared against each other |
| Text answered the same way before | Posted by the learned rule (after 2 equal answers; you can change this) |

An amount that fits more than one entry is never matched alone. Every automatic step shows why it was done and has **Undo**.

### Other modules are not touched
- The automation posts cash-management entries only. It never creates or changes customers, suppliers, invoices, bills,
  receipts, payments, stock or projects.
- A receipt or payment nobody has entered, and a returned cheque, are only suggested. A person confirms them, and needs
  write rights in Receivables or Payables.
- Receipts and payments have one **Reference** field and no other bank fields. It can be left blank: the document number is
  then the reference. For a received cheque, type the cheque number, with the bank before it if you like (`BOC 445566`).
- Saving a receipt or payment no longer runs bank matching. Matching happens on the reconciliation screen, on the schedule
  and when a statement arrives.

### Settings, per bank account
Matching level, accounts for charges, interest and unidentified deposits, posting limit, card clearing account and commission,
approval by a second person or by the finance manager alone, and automatic sending for approval.

### Statement feed
Settings › Statement feed gives a private address and key. A bank link, a mailbox script or a scheduled job can send
statement files there:
```bash
curl -X POST -H "x-feed-key: KEY" -H "x-file-name: statement.csv" --data-binary @statement.csv https://your-site/api/bank-feed/...
```
The key works for that one bank account and for nothing else. It is shown once and can be replaced or stopped.

## Automations (Administration › Automations)
One switch each, with the time, a "Run now" button and the last result. **Switch on the usual ones** starts the common set.

| Area | Automation |
|---|---|
| Cash management | Match statements and post charges · old lines, stale cheques and late reconciliations · low cash |
| Receivables | Overdue alerts · payment reminders by e-mail |
| Payables | Bills falling due |
| Receivables and payables | Repeating invoice or bill, drafted for review |
| Fixed assets | Depreciation |
| General ledger | Recurring journals · deferrals · next fiscal period · month-end checks |
| Tax | VAT return not filed · SSCL accrual |
| Inventory | Reorder requisitions · lots expiring |
| Projects | IOUs not settled |
| Approvals | Reminders |

Payment reminders are sent only if you connect e-mail: set `RESEND_API_KEY` and `MAIL_FROM`. Without them the messages are
kept under Administration › E-mails and nothing is sent.

## Updating from 2.5
1. Replace the code and deploy. Keep the environment variables and the database. No data conversion is needed.
2. Keep `CRON_SECRET` set in Vercel, so schedules also run when nobody opens the system.
3. Open Bank reconciliation › Settings for each bank account and choose the accounts for charges, interest and
   unidentified deposits.

## Limits
- PDF statements and old `.xls` files are not read. Download Excel or CSV from the bank.
- KRUXUS does not sign in to a bank. A direct link needs the bank's own service, which can use the statement feed.
- The layouts were tested with statements made for the test, not with files from your bank. Check the first real file.
