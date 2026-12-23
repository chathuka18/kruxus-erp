# KRUXUS 2.2 — bins inside warehouses, approved stock adjustments, SSCL

Built from the ByteFix (computer retail) test pack: every gap it found in 2.1 is closed here.

## Bins (Inventory › Profiles › Bins)
- A warehouse can hold any number of bins: shelves, racks, display tables, a receiving bay, an inspection area.
  Bin types: RECEIVING, STORAGE, DISPLAY, QC, DAMAGED, DISPATCH; each has a pick order.
- Stock value and cost stay at warehouse level; bins record *where* each unit, serial and lot sits.
- The first bin of a warehouse takes over all stock already there, so bins and warehouse totals always agree.
  Warehouses without bins work exactly as before.
- Receipts (GRN, opening, returns, transfers in) go to the bin named on the screen, else the RECEIVING bin.
- Issues (POS, invoices, transfers out, counts, write-offs): serial / lot units leave from the bin that holds them;
  other items from the bin named, else by pick order. QC and DAMAGED bins are never picked automatically.
- **Inventory › Bin move** for put-away, refilling the display and sending units to inspection (no GL).
- **Inventory › Where is it? (bin & serial)**: search by part of a serial or lot; lists warehouse, bin and quantity.
- **Bin movement log** of every bin change. A bin holding stock cannot be deactivated.
- Transfers between warehouses take a From bin and To bin; invoices, bills and GRNs take an optional bin.
- Result: a POS register now sells from every non-QC bin of its warehouse, and one invoice can take stock from any bin.

## Stock adjustment requests (Inventory › Adjustment requests)
- New approval map document type **Stock adjustments (write-offs and corrections)**, by amount, role or user.
- A request (item, warehouse, bin, quantity, serials, reason, offset) shows its estimated value; **Post** is refused until
  approved; the preparer cannot approve it.
- While such a map is active, direct Inventory › Adjustment is refused (opening stock and approved stock counts excepted).

## Store keepers post goods receipts
- Inventory write rights are enough to post a GRN against a purchase order; no purchasing role needed.

## Tax
- VAT return summary adds zero-rated supplies, exempt supplies, turnover and SSCL per month.
- **Tax › SSCL accrual**: Dr 6720 SSCL levy / Cr 2360 SSCL payable for a month (rate in basis points, default 250),
  once per month. Accounts 6720 and 2360 are added by the 2.2 upgrade. Confirm the base and rate with your tax adviser.

## Upgrade
- Schema version 22. An administrator signing in runs the upgrade (adds the SSCL accounts). No data migration is needed;
  create bins when ready — the first bin per warehouse adopts its existing stock.

## Tests
- `test/release-2.2.test.js` (bins, picking, QC block, transfers by bin, adjustment approvals, store-keeper GRN, VAT split, SSCL),
  `test/bytefix-retail.test.js`, `test/bins-ui.mjs` (screens). Full model suite: 133 pass; browser acceptance: pass.

## 2.2.1 — fix: giving a user access to a company
- A new company gets its predefined roles (and standard set-up) the moment it is created, so access can be given
  before anyone opens it. Before, the role list stayed empty until a system administrator opened the company.
- Creating a user no longer gives silent, role-less access to whichever company happened to be open. The New user
  form now shows the roles of the open company: tick roles to give access straight away, or leave them unticked and
  give access later under Administration › Users & company access.
- Giving access without ticking a role is refused with a clear message (it used to leave the person with an empty menu).
- On sign-in a person lands on the dashboard of a company where they have roles, not on the previous user's company and
  screen. A person with no access or no roles sees a message telling them what to ask for.
- Administration › Users lists every user of the client, showing whether they can access the open company.
- Projects › access templates also give company access when needed.
- Tests: `test/access-newco.test.js`, `test/access-ui.mjs`. Full model suite 134 pass; browser acceptance pass.

## 2.2.2 — areas restricted correctly by company and by user
Audited with two companies in one client (Projects on in one, off in the other) and users with different roles in each
(`test/access-areas.test.js`, `test/areas-ui.mjs`).

How it works now:
- **Company level (what the company uses):** Administration › Features, per company, inside the client's licence.
  Switching Projects on in one company sets up its accounts and cost categories there only; the other company has no
  Projects menu, screens, data or API access — not even for administrators. Switching an area off later hides its
  data too.
- **User level (what each person does in each company):** the roles ticked for that person in that company.
  The same person can be Project manager in one company and Accountant in another.

Fixed in this audit:
- The menu showed every area heading to everyone; it now shows an area only when the person can open one of its own
  screens (shared lists such as Items no longer make Sales or POS appear).
- Opening a blocked screen by its address now shows "Not available" with the reason (area off / role missing).
- Area overview pages show their figures (sales totals etc.) only to people with rights in that area.
- Menus follow the effective switches (company setting AND licence), the same as the server.
- Reports need read rights on their own area as well as Reports: stock reports for inventory roles, sales reports for
  sales roles, purchase reports for purchasing roles; financial statements, ledger, VAT and the management dashboard
  for accounting, finance or banking roles only. Other roles get a dashboard of shortcuts instead of financial figures.
- Store keeper role: sees purchase orders and goods receipts (to receive), no longer supplier bills or payments.
  Existing unedited Store keeper roles are updated automatically.
- New predefined role **Cashier (POS)**: POS and sales read/write, inventory read.
- Projects › Activate now respects the licence (it could switch on an unlicensed module).
- A workspace no longer sends data from an area switched off for the company; search ignores switched-off areas.
- Small fix: a request without a company number returns a clear message instead of a server error.
