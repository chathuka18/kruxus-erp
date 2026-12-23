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
