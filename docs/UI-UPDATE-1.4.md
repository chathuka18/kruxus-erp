# KRUXUS 1.4.0 - Acumatica-style screen layout

## What visibly changes

This release reworks the entire application chrome using the supplied Acumatica Sales Orders/workspace screenshots as the reference. It retains KRUXUS branding and existing workflows; it does not claim an identical licensed Acumatica product.

- Orange/red header with global search, company selector, Colombo date/time, working help, user information and sign out.
- Light gray workspace rail, outlined orange icons and a pale-orange active workspace.
- White workspace panels below the desktop header, orange shortcut tiles and categorized screen links.
- Flat white page canvas, screen titles and compact refresh/create toolbar.
- Inquiry grids with an icon action strip, All records/saved-view dropdown, list search, gray column headers, flat rows, peach selected-row highlight and record counts beside bottom pagination.
- Matching colors and square controls on forms, dialogs, reports and the login screen; responsive mobile navigation.

Toolbar buttons show tooltips on hover and retain accessible names. Use the filter icon for a quick filter; sliders for advanced AND/OR; sorting, columns, save, reset, Excel/PDF and export-all tools remain functional. Existing saved filter views are retained. Click a row to highlight it; use View/Open record to inspect it. Highlighting a row does not edit/post it.

No invoice, stock, journal, user or MongoDB settings are rewritten. The previous universal-search improvements remain included. Shared AR/AP transaction forms retain their document type choices. Missing production/GIN/approved-pricing/HV functionality is not added by a layout change.

## Run this build instead of an old frontend

1. Back up from your current working folder using npm run backup. Keep that folder and backup.
2. Extract the new ZIP separately. Enter its kruxus-mern directory containing package.json, frontend and server.
3. Copy your existing working MERN .env into this directory. Retain MONGODB_URI, MONGODB_DB and JWT_SECRET exactly.
4. Stop BOTH old frontend and backend Terminal processes with Control+C.
5. In the NEW directory run npm ci. Run npm pkg get version: it must print 1.4.0. Then run npm run build.
6. Start npm run dev. In a second Terminal in the SAME new directory start npm run frontend.
7. Open the URL actually printed by Vite. Refresh the browser. The header must be orange and the sidebar footer must say KRUXUS 1.4.0. A blue header is the earlier build.

Do not rerun setup, bootstrap or demo. No new database migration is required from 1.3.0. If upgrading from before 1.2.0, follow UPGRADE.md for saved-view indexes first.

## Update your existing Vercel site

Upload/commit this release's complete source to the repository/root used by your existing Vercel project, including frontend/src/UiIcon.tsx, Grid.tsx, main.tsx, WorkspaceNav.tsx, styles.css and package/lock files. Do not copy only server files, and do not nest the new project inside the old deployment root by accident. Keep the existing server environment variables and Atlas database. Exclude .env, backups, node_modules, dist and test-output from Git/uploads.

Deploy the NEW source commit. Redeploying an OLD deployment without updating its source will show the old interface again. When Vercel finishes, open the new deployment URL and check orange header + KRUXUS 1.4.0. If needed refresh with Command+Shift+R. Your live deployment was not accessed or changed during development.

Read VALIDATION.md for the test environment and remaining limits. Read LAKRASA-REQUIREMENTS-REVIEW.md for functional gaps.
