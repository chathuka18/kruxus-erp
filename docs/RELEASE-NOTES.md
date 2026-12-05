# Release 1.6.0 — 5 December 2026

Requested AR/AP/UI/master-data changes are mapped in REQUEST-COVERAGE-1.6.md. Read UPDATE-1.6-GUIDE.md for upgrade/use, and PRODUCTION-READINESS.md for tested scope and remaining limits. Schema 5 is additive/index-only; existing financial records/numbers remain. New invoice/bill sequences initialize lazily from legacy maxima.

# Release 1.5.0 — 2 December 2026

All four bank-reconciliation phases: references/cheques/duplicates, multi-format statement import, tiered matching and two-panel workspace, independent approval/locks/reports/audit and scheduled matching. Existing financial records are preserved; schema 4 is index-only. Read BANK-SPEC-COVERAGE.md for FX, deployment and pilot limits.

# UI release 1.4.0 - 30 November 2026

Reworked application chrome beyond navigation: orange header and search, company/date/user/help sections, light-gray workspace rail, white panels below the header, orange shortcut tiles, flat screen toolbar/forms/grids, tooltip-labelled icon actions, saved-filter/list-search row, selected-row highlighting and bottom record counts/pagination. Added a visible KRUXUS 1.4.0 footer and instructions to verify the correct frontend source is running.

Universal-search fixes and existing database compatibility remain. No financial schema or posting changes. Read UI-UPDATE-1.4.md before updating.

# Workspace release 1.3.0 - 27 November 2026

Replaced the long sidebar with workspace panels, shortcut tiles, per-browser user/company Favorites and Recent screens, All screens, keyboard focus/close controls and mobile navigation. Existing routes and document types remain available.

Universal search broadens fields, handles multi-word/literal queries, joins authorized customer/supplier/item references, ranks exact/prefix matches, validates paging and reads collections concurrently. Added explicit loading/error/empty states, type selection, header type reset and stale-response/company-switch protection.

Financial posting and schema version 3 are unchanged. Keep existing database/settings; read WORKSPACES-AND-SEARCH.md. No manufacturing or invoice-linked GIN implementation is claimed.

# Grid release 1.2.0 — 25 November 2026

Added typed column filters, quick chips, nested AND/OR groups, five-level sorting, column selection, personal/admin-shared saved views, per-user defaults, record pagination and filtered exports. Catalog predicates apply before grouping and table totals. Saved views enforce company/user/screen permissions.

Includes the Lakrasa requirements review and grid guide. Manufacturing and invoice posting behavior remain as before. Migration verifies metadata indexes only; see UPGRADE.md.

# Expanded MERN release 1.1.0 — 24 November 2026

Added partial AR/AP credit/physical-return/refund and credit-application workflows; customer/supplier advances; separate partial fulfillment and GRNI; POS sessions, mixed tenders, returns and cash closing; FIFO/WAC lot/serial/expiry controls; independently approved stock counts and value adjustments; bank CSV import/duplicate detection/auto-match/candidates/unmatch; linked supplier-payment cheques and payment plans; dated FX document values, realized settlements and revaluation; revalued-invoice credits; straight-line/reducing-balance asset depreciation, existing-journal capitalization, transfers and disposal; procurement award approval; repair reservations/unused returns/warranty claims; withholding; budgets/dimensions; fiscal year close; company/branch maintenance; create-only CSV preview/commit; the original report definitions/dataset engine; comparison columns, basic charts and invoice printing.

Added beginner setup wizard, index migration command and expanded operating/upgrade guides. Original MySQL data is untouched. Review COVERAGE.md for the remaining source-parity and operational boundaries.
