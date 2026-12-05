# Sorting, filtering and exports — KRUXUS 1.2.0

The controls follow Acumatica Modern UI interaction patterns. They are not a pixel-identical implementation or a claim of full Acumatica feature parity.

## Filter a list

Open Customers, Suppliers, Invoices or another record list. Click a column heading to open its menu. Choose a sort direction or filter condition, enter a value and click Apply. Active filters appear as chips and highlight their column. Click a chip to edit it or its × to remove it. Drag a heading into the chip area to create a filter. Right-click a cell, or focus it and press Shift+F, to filter by its exact value.

Text fields support contains, starts/ends with, equality and exclusion. Numbers support comparisons and inclusive ranges. Enter amounts in ordinary currency units: 2,500 means LKR 2,500. Date fields support comparisons, ranges and relative days/weeks/months. Relative periods use the Asia/Colombo business date; weeks start Monday. Boolean fields offer Yes/No. Null means missing; empty means present empty text. Multiple values use semicolon-separated lists, with checkboxes for known field options.

Quick filters are combined with AND. Search this list also combines with active filters. Use Advanced filter for grouped AND/OR conditions, for example Status = Posted AND (Customer = A OR Customer = B). Invalid values and reversed ranges show an error.

## Save and sort

Set filters, sorting, visible columns and page size, then click Save filter. Name a new view or update your selected view. Personal filters belong to your signed-in user and company/screen. Only an administrator can publish shared filters. Other authorized readers can use a shared filter without changing it. Set default affects your own login and restores the view when reopening the screen. Delete filter deletes only the view.

Sort settings accepts up to five fields in priority order. Headings show direction and priority. Columns chooses visible fields; hiding a column preserves its active conditions. Reset returns the current grid to the default unsaved state; it does not delete saved views.

## Pages, reports and exports

Record lists offer 10, 25, 50 or 100 rows per page. Filtering and sorting happen before pagination. Export Excel/PDF includes every matching row across pages, using visible columns. Export all ignores search and filter predicates over the loaded authorized records; it does not bypass company access.

Catalog reports filter source rows before grouping, charts and table totals. Their exports follow those filtered results and selected columns. Separate statement-summary cards cover the full generated period and are labelled accordingly. Change a report period and click Run report to refresh underlying data.

## Scope and limits

Controls run in the browser over data loaded through authorized APIs. This is not server-side pagination or a large-ledger performance guarantee. Filters are not security boundaries. Saved views are metadata and do not alter invoices, quantities, costs or journals.

Shared controls cover existing record and catalog report tables. Forms, dashboard cards, printed invoices and specialized non-grid views are not Acumatica screens. Read LAKRASA-REQUIREMENTS-REVIEW.md for missing business workflows.

Reference: Acumatica official Modern UI guide, 2026 R1: https://github.com/Acumatica/Acumatica-AI-Resources/blob/2026R1/Documentation/InterfaceGuide/UIG__con_Modern_UI_Filters.md
