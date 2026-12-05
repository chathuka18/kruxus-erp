# Lakrasa requirements review — 25 November 2026

Source reviewed: **Tab 1.docx**, titled **Lakrasa ERP Implementation Map — final v3**, dated 24 November 2026. The attachment contains nine process sections, ten tables and two embedded process/implementation diagrams. Its referenced **FRD tab was not included**. This assessment compares the supplied map with KRUXUS MERN 1.1.0 and the grid-only upgrade in 1.2.0.

**Decision: the current application does not yet meet Lakrasa's manufacturing go-live requirements.** The grid upgrade is independently deliverable. This release does not switch invoice stock posting, revalue existing batches, invent production records or reinterpret prior transactions.

## Material process changes

1. **Invoice and GIN must be separate.** Existing standalone stock invoices recognize revenue/tax and issue inventory/COGS at invoice posting. Existing sales-order fulfillment issues stock before a linked invoice. Lakrasa requires invoice first (AR/revenue/tax only), then a stores-created GIN (FG reduction/COGS). Neither current mode is the exact requested sequence.
2. **Manufacturing needs a new batch lifecycle.** A repair WIP workflow is not a production batch. RM issue, packing consumption, finished packs, weighed wastage, yield, unaccounted quantity and closed-batch costing need dedicated records, permissions and reconciliation.
3. **Selected-batch cost is required.** Existing lot/serial tags control quantities and expiry; their cost is still consumed from item FIFO/WAC layers. Selecting an FG lot does not yet guarantee dispatch at that production batch's actual pack cost.
4. **High-value store controls are more restrictive than existing inventory access.** A general inventory permission or adjustment action must not bypass the named-user, batch-only issue, blind count and finance approval rules.
5. **Approval policy must be configured, not guessed.** The map leaves several values open and contains an approval-threshold ambiguity described below.

## Traceability and gaps

Status meanings: Existing = useful implementation is present but needs client acceptance; Partial = some reusable behavior exists; Missing = a distinct implementation is required; New = added in the grid release. No row below implies successful Lakrasa acceptance testing.

| ID | Requirement | Current status | Required work / acceptance evidence |
|---|---|---|---|
| LAK-01 | Customer category, price category, credit days, credit limit, rep, TIN | Partial | Terms/limit/TIN exist. Add controlled category, price category and sales-rep masters/links. Validate mandatory values and historical reporting snapshots. |
| LAK-02 | Master-data owner is the only editor | Partial | Module grants exist; introduce master-owner permissions distinct from transaction entry, including API enforcement. |
| LAK-03 | Supplier bank-detail changes require approval | Missing | Add protected bank details, before/after proposed changes and independent approval. Do not directly overwrite approved details. |
| LAK-04 | RM / packing / FG types; kg/g, pack weight, shelf life and high-value flag | Partial | STOCK/SERVICE, unit text, barcodes and tracking exist. Add business types, fixed units/conversions, pack weight, shelf-life and high-value policy. |
| LAK-05 | RM, WIP, FG/Sales and High-value stores each mapped to a GL account | Missing | Warehouses exist, but inventory accounts are item-level. Add store/item-class account mapping and reconcile every store; plan migration of existing stock values. |
| LAK-06 | Approved manual FG prices by customer price category | Missing | An item's editable sales price is not an approved category price list. Add dated price versions, approval and invoice price enforcement; retain agreed price snapshots. No automated markup or break-even engine in stage 1. |
| LAK-07 | Single PR with item, net kg and required date; copied to PO | Partial | Requisitions and PO creation exist; add required date, net-weight unit validation and the exact single-document process. |
| LAK-08 | One-level manager/director approval by PO value | Partial | Independent requisition/order/award controls exist. Configure roles, threshold, value calculation and whether below-threshold approval is required; do not add unnecessary approvals at every step. |
| LAK-09 | GRN records manual net received weight; automatic lot number | Partial | Partial receipts/GRNI exist. Add automatic lot generation, unit/shelf-life rules and explicit net-weight entry. Do not calculate initial moisture loss or create an automatic debit note. |
| LAK-10 | Bill copied from GRN = GRN kg × PO price; only external invoice number/date entered | Partial | Linked bill drafts exist. Restrict relevant edits, preserve order price/tax snapshots, distinguish supplier invoice date from receipt date and prevent duplicate billing. |
| LAK-11 | Partial receipt retains open quantity; short-close remainder | Partial | Partial receipts retain an order balance. Add audited short-close with reason and prevent further receipt of the cancelled remainder. |
| LAK-12 | Payment only against approved bills | Partial | Allocations/payment plans exist; enforce the agreed bill approval condition on every payment path. |
| LAK-13 | Production batch issues RM into WIP automatically | Missing | New batch document/material issue and Dr WIP / Cr RM inventory. Track source lots, quantities and actual issued cost. |
| LAK-14 | Grinding and packing are steps inside one batch | Missing | Model both within the same batch; do not create intermediate warehouse transfers. |
| LAK-15 | Manually entered input/output/wastage; calculated yield and unaccounted weight | Missing | Capture scale inputs; calculate only from recorded weights. Define rounding, tolerance, supervisor review and close rules. |
| LAK-16 | FG cost = RM + packing, allocated to actual packs; overhead stays expense | Missing | Completion must post Dr FG / Cr WIP and packing inventory at conserved costs, with rounding remainder allocation and no overhead capitalization. |
| LAK-17 | Batch traceability through FG dispatch and returns | Missing | Lot tags alone are insufficient; retain batch-to-input-to-output-to-GIN references and cost lineage. |
| LAK-18 | Invoice created without quotation, uses approved price and credit check | Partial | Direct invoices and a credit-limit check exist. Add category prices and approved override; select the correct invoice stock-posting mode prospectively. |
| LAK-19 | GIN manually raised from invoice; copied lines, FEFO, batch-cost COGS, delivery print | Missing | New invoice-linked dispatch workflow with partial/over-dispatch checks, FEFO lot selection and correct selected-batch cost. Invoice must not also move stock. |
| LAK-20 | Cash / cheque / transfer receipt allocated to invoices | Partial | Receipt allocation and generic cash/bank accounts exist. Agree explicit incoming-cheque register/clear/bounce treatment; current linked cheque register is for supplier payments. |
| LAK-21 | Return against invoice; resaleable FG return or damaged write-off | Partial | Credits and physical returns exist. Add GIN/returned-batch limits, actual returned cost lineage and separate approved damaged-goods write-off. |
| LAK-22 | High-value store only; named users receive/issue | Missing | Backend must check item/store and named-user authorization on receipts, transfers, adjustments, sales, POS, returns and batch operations. |
| LAK-23 | High-value quantity precision 0.1 g | Partial | Quantity arithmetic supports four decimal places in an item's unit. Add explicit kg/g conversion and reject excess precision under the high-value policy. |
| LAK-24 | High-value issues only with production batch number | Missing | A general adjustment, POS or invoice must not provide an alternate issue path. |
| LAK-25 | Daily blind count and finance-approved adjustments | Missing | Existing counts expose expected quantity and require an independent approver. Add genuinely blind API responses/exports, daily completeness and a finance-specific approval role; no direct-adjustment bypass. |
| LAK-26 | Audit includes user, time and before/after | Partial | Audit actions/user/time exist; full before/after snapshots are not consistently recorded. Add immutable-at-application-level change snapshots and restricted audit access. |
| LAK-27 | Five month-end checks, then lock period | Partial | Periods/reconciliation exist. Add unbilled GRN, invoiced-not-dispatched, open batch, count-vs-book and bank check gates with visible exceptions. |
| LAK-28 | Stock/GL reconciliation and financial statements | Existing / extend | Existing controls must be extended for store mappings, WIP, packing, batch cost and dispatch timing, then accepted against the client ledger. |
| LAK-29 | Priority-1 manufacturing/ageing/margin reports | Missing / partial | See the report checklist below. Do not substitute generic stock valuation for production ageing/wastage evidence. |
| LAK-30 | CRM customer/supplier history and rankings | Partial | Masters/reports exist. Add a linked party workspace with orders, invoices, balances, returns and the required categories/weights. |
| LAK-31 | Acumatica-style sorting/filtering | New in 1.2.0 | Column menus, typed predicates, quick chips, grouped AND/OR, personal/shared/default filters, multi-sort, cell filtering, column selection, client pagination and matching exports. Modern-style implementation, not a claim of identical proprietary UI. |
| LAK-32 | Real-batch tests and month-long parallel run | Pending client acceptance | The attached sample is an acceptance target, not proof that production has been implemented. Plan controlled opening balances and reconciliation before live use. |

## Priority report checklist

| Report | Readiness for Lakrasa |
|---|---|
| Stock balance and valuation by RM/WIP/FG/High-value store | Partial: warehouse quantities exist; WIP production and per-store GL mapping missing. |
| FG ageing 0–30 / 31–60 / 61–90 / 90+ days and days to expiry | Missing: requires production dates and batch quantities/values retained through dispatch. |
| Stock movement opening / in / out / closing | Partial: movements exist; add required store/batch and opening/closing presentation. |
| Production batch and monthly wastage summary | Missing: no manufacturing batch source records. |
| Top suppliers: spend and kg | Partial: spend/receipt reporting exists; reliable kg conversion and supplier-weight metrics needed. |
| Open PO and GRNI | Partial: receipts/GRNI exist; add short-close and per-receipt unbilled balances. |
| Top customers: revenue, packs and gross profit | Partial: current reports need price category/rep/batch COGS and return adjustments. |
| Sales by item/category/rep and margin by SKU/customer | Partial: category/rep data and dispatch-based actual production costs missing. |
| Invoiced not dispatched | Missing: depends on the new invoice-to-GIN relationship. |
| Customer ageing | Existing; retest with price/credit override and incoming-cheque changes. |
| P&L / balance sheet / trial balance | Existing; extend and reconcile to manufacturing postings. |
| High-value blind-count variance / before-after audit | Missing specialized controls and report. |
| Management dashboard | Partial general finance dashboard; required batch wastage/FG age/category metrics missing. |
| RM price trend (priority 2) | Partial purchase history; define consistent net kg and currency basis. |

## Acceptance examples from the map

These are future acceptance tests, **not passed manufacturing tests**:

- PO 100 kg; GRN 98 kg: stock and linked bill record 98 kg; remaining order quantity is 2 kg. No moisture-loss debit note is created. A later receipt or an approved short-close resolves the remainder.
- Issue 15.00 kg RM at LKR 1,000/kg: RM decreases LKR 15,000 and WIP increases by the same value.
- Complete 40 packs × 250 g = 10.00 kg; enter weighed wastage 5.00 kg. Unaccounted = 0.00 kg; yield = 66.666…%; wastage = 33.333…%. Presentation rounding must not alter quantities/cost.
- Consume packing 40 × LKR 25 = LKR 1,000. FG batch value = LKR 16,000 and cost per pack = LKR 400. WIP and packing balances clear correctly. No overhead is added to stock.
- Invoice 10 of these packs: AR/revenue/tax post; inventory and COGS do not change. GIN for those 10 packs: FG falls LKR 4,000 and COGS rises LKR 4,000, once only.
- Reject over-dispatch, dispatch from an expired batch, duplicate batch completion, issue by an unnamed high-value user and any direct bypass of approved high-value adjustments.
- A blind-count user cannot retrieve book quantity through another endpoint, export, report, saved filter or browser response.
- Existing invoices already posted with stock must not be dispatched again by the new GIN workflow. Keep an immutable posting-mode snapshot or perform an explicitly reviewed migration.

## Decisions required before accounting workflow implementation

1. The separate FRD with detailed rules, roles and test cases.
2. Which items/spices are high-value, and whether the flag applies to RM, FG or both.
3. PO approval limit in LKR and the people/roles approving above/below it. The map says approvals only above a limit in its design rules, but its procurement section assigns a purchasing manager below and a director above: resolve whether every PO needs one approval or only high-value POs do.
4. Price-list change approver, stock-adjustment finance approver, credit-limit override approver and named high-value store users.
5. Credit-limit hard block or warning, including who may override and what evidence is retained.
6. Production unaccounted-weight tolerance and whether a nonzero difference blocks closing or requires supervisor acknowledgement.
7. Which existing inventory/documents will be used for cutover and how already-dispatched invoices will be identified.

## Safe implementation order

1. Confirm FRD/policies and approve the account/unit/store/price-category mapping.
2. Add manufacturing masters and batch cost/quantity ledger in an isolated test company/database.
3. Implement invoice-only posting and invoice-linked GIN prospectively, with legacy-document protection.
4. Add high-value restrictions, approvals and month-end exception gates on all backend paths.
5. Build reports from those actual sources, then run the supplied batch examples, real production batches and the month-long parallel reconciliation.

The initial map's indicative timeline is not a guarantee; production acceptance and reconciled data cutover are the gates.
