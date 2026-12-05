# Requested adjustments — implementation map

| Request | Release 1.6 implementation | Evidence / boundary |
|---|---|---|
| One header search | One debounced header input; separate navigation entry and secondary input removed | Browser contact/reference lookup, results and empty feedback |
| Workspaces/segments | Categorized transactions/profiles/inquiries and related report catalogs | Browser workspace navigation, inventory/AP report scope |
| Click-to-start filtering | Column-local sort/filter popover; existing saved/advanced views retained | Browser popup, nested AND/OR, defaults, hidden columns and sort priority |
| Authorized customer deletion | Admin or explicit canDelete+Write authority; reason/version guard; unused-only audited tombstone | Real DB authority, related-record rejection and search/read exclusion |
| Invoices (AR) | Dedicated scoped AR list, form/default type | Browser create/post/total/filter/export |
| Bills (AP) | Dedicated scoped AP list, form/default type | Browser create/post; no AR rows |
| Slow customers/suppliers | Parallel workspace reads, compact lookups, remote party search and paged master grids | Real DB compact bound, remote retrieval, sorted/filter/export scope; live latency unmeasured |
| Cash sale in AR | Atomic invoice/stock/receipt, visible cash-sale list | Browser and existing transaction tests |
| Currency default/dropdown | Company currency defaults; standard/configured currency choices; dated rates | Browser LKR default; real FX accounting tests |
| Weight/UOM | Defined units/dimensions, item base UOM and fractional quantity display | API validation/immutability and browser item setup; no conversion matrix |
| Invoice numbering | Separate company AR/AP monotonic sequences; legacy-aware lazy initialization | Real DB consecutive numbering and rollback test; drafts keep numbers |
| Amount in GI | Total, outstanding and paid/applied fields; currency-aware exports | Browser amount/range and workbook values |
| AR/AP separation | Dedicated invoices/bills, receipts/payments, memos, advances and foreign-payment routes | Real side/party guards; browser separate lists and forms |
| AR/AP credit/debit memos | Draft/edit/void/post, original-line decreasing memos, linked payable/receivable increasing charges, applications/refunds | Real four-direction posting, stale/version, approvals and FX snapshot checks |
| P&L report | Structured financial statement, GL categories and exports | Net profit agrees with ledger; browser PDF; comparison grids retained |
| Subaccounts | GL master, item default, financial/journal-line dimension and GL filter | Real invoice/inventory/COGS propagation; browser master/item setup; not every legacy specialist path populated |
| Item creation | Required form fields, reviewed GL defaults, defined UOM, costing/tracking/tax/subaccount validation | Existing inventory tests plus new item/UOM controls |
| Allocations/prepayments | Partial/multiple allocations, total/allocated/unapplied display, excess/fully unapplied receipt, later application, existing refunds | AR and AP real tests prove later application does not move bank again; native FX wallets remain out of scope |

Production controls added: HTTP-only SameSite browser sessions, cross-site cookie mutation protection, logout token invalidation, no-store API responses, production CSP/security headers and dependency-chain updates. Bearer-token integrations remain supported. The exact production-acceptance boundaries are in PRODUCTION-READINESS.md; this map does not assert Acumatica feature parity or error-free operation.
